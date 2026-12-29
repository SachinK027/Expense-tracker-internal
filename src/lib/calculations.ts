import type {
  BalancePair,
  GroupExpense,
  MemberBalance,
  PersonPairBalance,
  Settlement,
  TiffinMeal,
} from '@/types/database'
import { roundMoney } from './utils'

function pairKey(a: string, b: string) {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

/** Remaining each participant still owes on one expense (after fronting + repayments) */
export function participantRemaining(exp: GroupExpense, userId: string): number {
  const share = Number(exp.expense_participants?.find((p) => p.user_id === userId)?.share_amount || 0)
  const fronted = Number(exp.expense_payments?.find((p) => p.user_id === userId)?.amount || 0)
  const repaid = (exp.expense_repayments || [])
    .filter((r) => r.from_user_id === userId)
    .reduce((s, r) => s + Number(r.amount), 0)
  return roundMoney(Math.max(0, share - fronted - repaid))
}

export function participantCredited(exp: GroupExpense, userId: string): number {
  const share = Number(exp.expense_participants?.find((p) => p.user_id === userId)?.share_amount || 0)
  const fronted = Number(exp.expense_payments?.find((p) => p.user_id === userId)?.amount || 0)
  const received = (exp.expense_repayments || [])
    .filter((r) => r.to_user_id === userId)
    .reduce((s, r) => s + Number(r.amount), 0)
  return roundMoney(Math.max(0, fronted - share - received) + Math.max(0, received - Math.max(0, fronted - share)))
}

/** Net credit left for a fronting payer on this expense */
export function payerStillOwed(exp: GroupExpense, userId: string): number {
  const share = Number(exp.expense_participants?.find((p) => p.user_id === userId)?.share_amount || 0)
  const fronted = Number(exp.expense_payments?.find((p) => p.user_id === userId)?.amount || 0)
  const received = (exp.expense_repayments || [])
    .filter((r) => r.to_user_id === userId)
    .reduce((s, r) => s + Number(r.amount), 0)
  return roundMoney(Math.max(0, fronted - share - received))
}

interface OpenDebt {
  expenseId: string
  from: string
  to: string
  amount: number
}

export interface ResolvedGroup {
  /** Net open amount per pair, keyed by pairKey */
  ledger: Map<string, number>
  /** Expenses with settle-up payments applied, so each split shows what is really still due */
  expenses: GroupExpense[]
}

/** What each participant still owes each payer on one expense (after "Mark paid") */
function openDebtsFor(exp: GroupExpense): OpenDebt[] {
  const payments = exp.expense_payments || []
  const parts = exp.expense_participants || []
  const repayments = exp.expense_repayments || []
  const out: OpenDebt[] = []

  for (const part of parts) {
    const stillOwes = participantRemaining(exp, part.user_id)
    if (stillOwes <= 0.001) continue

    const creditors = payments
      .filter((p) => p.user_id !== part.user_id)
      .map((p) => {
        const theirShare = Number(parts.find((x) => x.user_id === p.user_id)?.share_amount || 0)
        const received = repayments
          .filter((r) => r.to_user_id === p.user_id)
          .reduce((s, r) => s + Number(r.amount), 0)
        const credit = roundMoney(Number(p.amount) - theirShare - received)
        return { userId: p.user_id, credit: credit > 0 ? credit : Number(p.amount) }
      })
      .filter((c) => c.credit > 0)

    const creditSum = creditors.reduce((s, c) => s + c.credit, 0)
    let left = stillOwes
    creditors.forEach((c, i) => {
      const amount = i === creditors.length - 1 ? left : roundMoney(stillOwes * (c.credit / creditSum))
      left = roundMoney(left - amount)
      if (amount > 0) out.push({ expenseId: exp.id, from: part.user_id, to: c.userId, amount })
    })
  }
  return out
}

/**
 * Walks splits and settle-up payments in the order they were recorded.
 * A settle-up clears the oldest open splits between those two people. Anything paid beyond that is kept
 * as credit, and a credit that only closes a loop (A paid C, A owes B, B owes C) clears the whole loop.
 */
export function resolveGroup(expenses: GroupExpense[], settlements: Settlement[]): ResolvedGroup {
  let open: OpenDebt[] = []
  const covered: OpenDebt[] = []
  const credits = new Map<string, number>() // "holder|ower" => ower owes holder
  const people = new Set<string>()

  const creditOf = (holder: string, ower: string) => credits.get(`${holder}|${ower}`) || 0
  const addCredit = (holder: string, ower: string, amount: number) => {
    const next = roundMoney(creditOf(holder, ower) + amount)
    if (next > 0.001) credits.set(`${holder}|${ower}`, next)
    else credits.delete(`${holder}|${ower}`)
  }
  // Running totals of `open` per direction, so large groups stay fast
  const totals = new Map<string, number>()
  const openTotal = (from: string, to: string) => totals.get(`${from}|${to}`) || 0
  const addOpen = (from: string, to: string, amount: number) =>
    totals.set(`${from}|${to}`, roundMoney(openTotal(from, to) + amount))
  const net = (from: string, to: string) =>
    roundMoney(openTotal(from, to) - openTotal(to, from) + creditOf(to, from) - creditOf(from, to))

  /** Clears up to `amount` of from→to splits, oldest first. Returns what was not used. */
  const consume = (from: string, to: string, amount: number) => {
    let left = amount
    for (const d of open) {
      if (left <= 0.001) break
      if (d.from !== from || d.to !== to) continue
      const use = roundMoney(Math.min(d.amount, left))
      d.amount = roundMoney(d.amount - use)
      left = roundMoney(left - use)
      covered.push({ ...d, amount: use })
    }
    if (left !== amount) {
      addOpen(from, to, roundMoney(left - amount))
      open = open.filter((d) => d.amount > 0.001)
    }
    return left
  }

  const pay = (from: string, to: string, amount: number) => {
    // Settling up settles the net, so splits owed in both directions cancel first
    const mutual = Math.min(openTotal(from, to), openTotal(to, from))
    if (mutual > 0) {
      consume(from, to, mutual)
      consume(to, from, mutual)
    }
    const owedAsCredit = Math.min(creditOf(to, from), amount)
    if (owedAsCredit > 0) addCredit(to, from, -owedAsCredit)
    const left = consume(from, to, roundMoney(amount - owedAsCredit))
    if (left > 0.001) addCredit(from, to, left)
  }

  const findPath = (start: string, end: string): string[] | null => {
    const prev = new Map<string, string>()
    const queue = [start]
    const seen = new Set(queue)
    while (queue.length) {
      const cur = queue.shift()!
      for (const next of people) {
        if (seen.has(next) || net(cur, next) <= 0.001) continue
        seen.add(next)
        prev.set(next, cur)
        if (next === end) {
          const path = [end]
          while (path[0] !== start) path.unshift(prev.get(path[0])!)
          return path
        }
        queue.push(next)
      }
    }
    return null
  }

  const clearLoops = () => {
    for (let guard = 0; guard < 500; guard++) {
      let changed = false
      for (const [key, credit] of [...credits]) {
        const [holder, ower] = key.split('|')
        const path = findPath(holder, ower)
        if (!path) continue
        let amount = credit
        for (let i = 0; i < path.length - 1; i++) amount = Math.min(amount, net(path[i], path[i + 1]))
        addCredit(holder, ower, -amount)
        for (let i = 0; i < path.length - 1; i++) pay(path[i], path[i + 1], amount)
        changed = true
        break
      }
      if (!changed) return
    }
  }

  const time = (v?: string) => (v ? Date.parse(v) || 0 : 0)
  const events = [
    ...expenses.map((exp) => ({ at: time(exp.created_at), exp, settlement: null as Settlement | null })),
    ...settlements.map((settlement) => ({ at: time(settlement.created_at), exp: null as GroupExpense | null, settlement })),
  ].sort((a, b) => a.at - b.at || (a.exp ? 0 : 1) - (b.exp ? 0 : 1))

  for (const ev of events) {
    if (ev.exp) {
      for (const debt of openDebtsFor(ev.exp)) {
        people.add(debt.from)
        people.add(debt.to)
        open.push(debt)
        addOpen(debt.from, debt.to, debt.amount)
        const prepaid = Math.min(creditOf(debt.from, debt.to), debt.amount)
        if (prepaid > 0) {
          addCredit(debt.from, debt.to, -prepaid)
          consume(debt.from, debt.to, prepaid)
        }
      }
    } else if (ev.settlement) {
      people.add(ev.settlement.from_user_id)
      people.add(ev.settlement.to_user_id)
      pay(ev.settlement.from_user_id, ev.settlement.to_user_id, Number(ev.settlement.amount))
    }
    if (credits.size) clearLoops()
  }

  const ledger = new Map<string, number>()
  for (const a of people) {
    for (const b of people) {
      if (a < b) ledger.set(pairKey(a, b), net(a, b))
    }
  }

  const byExpense = new Map<string, OpenDebt[]>()
  for (const c of covered) byExpense.set(c.expenseId, [...(byExpense.get(c.expenseId) || []), c])

  return {
    ledger,
    expenses: expenses.map((exp) => {
      const extra = byExpense.get(exp.id)
      if (!extra) return exp
      return {
        ...exp,
        expense_repayments: [
          ...(exp.expense_repayments || []),
          ...extra.map((c, i) => ({
            id: `settled-${exp.id}-${i}`,
            expense_id: exp.id,
            group_id: exp.group_id,
            from_user_id: c.from,
            to_user_id: c.to,
            amount: c.amount,
            payment_date: exp.expense_date,
            notes: null,
            created_by: c.from,
            created_at: exp.created_at,
          })),
        ],
      }
    }),
  }
}

export function amountOwedBetween(ledger: Map<string, number>, from: string, to: string): number {
  if (from === to) return 0
  const key = pairKey(from, to)
  const v = ledger.get(key) || 0
  if (from < to) return Math.max(0, roundMoney(v))
  return Math.max(0, roundMoney(-v))
}

export function computeMyPairBalances(
  myId: string,
  members: { user_id: string; name: string; avatarUrl?: string | null }[],
  { ledger, expenses }: ResolvedGroup
): PersonPairBalance[] {
  return members
    .filter((m) => m.user_id !== myId)
    .map((m) => {
      const iOweThem = amountOwedBetween(ledger, myId, m.user_id)
      const theyOweMe = amountOwedBetween(ledger, m.user_id, myId)
      const net = roundMoney(theyOweMe - iOweThem)

      const related: string[] = []
      for (const exp of expenses) {
        const iLeft = participantRemaining(exp, myId)
        const theyLeft = participantRemaining(exp, m.user_id)
        const iCred = payerStillOwed(exp, myId)
        const theyCred = payerStillOwed(exp, m.user_id)
        const bothIn =
          (exp.expense_participants || []).some((p) => p.user_id === myId || p.user_id === m.user_id) &&
          ((exp.expense_participants || []).some((p) => p.user_id === myId) ||
            (exp.expense_payments || []).some((p) => p.user_id === myId)) &&
          ((exp.expense_participants || []).some((p) => p.user_id === m.user_id) ||
            (exp.expense_payments || []).some((p) => p.user_id === m.user_id))
        if (!bothIn) continue
        if ((iLeft > 0.01 && theyCred > 0.01) || (theyLeft > 0.01 && iCred > 0.01)) {
          related.push(exp.id)
        }
      }

      return {
        userId: m.user_id,
        name: m.name,
        avatarUrl: m.avatarUrl,
        net,
        unpaidExpenseCount: related.length,
        relatedExpenseIds: related,
      }
    })
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
}

export function computeGroupBalances(
  members: { user_id: string; name: string }[],
  expenses: GroupExpense[],
  settlements: Settlement[]
): MemberBalance[] {
  const map = new Map<string, MemberBalance>()
  for (const m of members) {
    map.set(m.user_id, { userId: m.user_id, name: m.name, paid: 0, owed: 0, net: 0 })
  }

  for (const exp of expenses) {
    for (const p of exp.expense_payments || []) {
      const bal = map.get(p.user_id)
      if (bal) bal.paid = roundMoney(bal.paid + Number(p.amount))
    }
    for (const part of exp.expense_participants || []) {
      const bal = map.get(part.user_id)
      if (bal) bal.owed = roundMoney(bal.owed + Number(part.share_amount))
    }
    for (const r of exp.expense_repayments || []) {
      const from = map.get(r.from_user_id)
      const to = map.get(r.to_user_id)
      if (from) from.paid = roundMoney(from.paid + Number(r.amount))
      if (to) to.owed = roundMoney(to.owed + Number(r.amount))
    }
  }

  for (const s of settlements) {
    const from = map.get(s.from_user_id)
    const to = map.get(s.to_user_id)
    if (from) from.paid = roundMoney(from.paid + Number(s.amount))
    if (to) to.owed = roundMoney(to.owed + Number(s.amount))
  }

  for (const bal of map.values()) bal.net = roundMoney(bal.paid - bal.owed)
  return Array.from(map.values())
}

export function suggestSettlements(balances: MemberBalance[]): BalancePair[] {
  const debtors = balances
    .filter((b) => b.net < -0.01)
    .map((b) => ({ id: b.userId, amount: roundMoney(-b.net) }))
    .sort((a, b) => b.amount - a.amount)
  const creditors = balances
    .filter((b) => b.net > 0.01)
    .map((b) => ({ id: b.userId, amount: roundMoney(b.net) }))
    .sort((a, b) => b.amount - a.amount)

  const suggestions: BalancePair[] = []
  let i = 0
  let j = 0
  while (i < debtors.length && j < creditors.length) {
    const pay = roundMoney(Math.min(debtors[i].amount, creditors[j].amount))
    if (pay > 0) suggestions.push({ from: debtors[i].id, to: creditors[j].id, amount: pay })
    debtors[i].amount = roundMoney(debtors[i].amount - pay)
    creditors[j].amount = roundMoney(creditors[j].amount - pay)
    if (debtors[i].amount < 0.01) i++
    if (creditors[j].amount < 0.01) j++
  }
  return suggestions
}

export function calculateShares(
  total: number,
  splitType: 'equal' | 'exact' | 'percentage' | 'shares',
  participants: { userId: string; value?: number | null }[]
): { userId: string; shareAmount: number }[] {
  if (!participants.length) return []
  const n = participants.length

  if (splitType === 'equal') {
    const base = Math.floor((total * 100) / n) / 100
    const shares = participants.map((p) => ({ userId: p.userId, shareAmount: base }))
    const remainder = roundMoney(total - roundMoney(base * n))
    if (shares.length) shares[0].shareAmount = roundMoney(shares[0].shareAmount + remainder)
    return shares
  }
  if (splitType === 'exact') {
    // value = number → fixed amount; value = null/undefined → auto-share leftover equally
    const fixed = participants.filter((p) => p.value != null && !Number.isNaN(Number(p.value)))
    const auto = participants.filter((p) => p.value == null || Number.isNaN(Number(p.value)))
    const fixedSum = roundMoney(fixed.reduce((s, p) => s + Number(p.value || 0), 0))

    if (auto.length === 0) {
      return participants.map((p) => ({ userId: p.userId, shareAmount: roundMoney(Number(p.value || 0)) }))
    }

    const leftover = roundMoney(total - fixedSum)
    const pot = Math.max(0, leftover)
    const base = Math.floor((pot * 100) / auto.length) / 100
    const rem = roundMoney(pot - roundMoney(base * auto.length))
    const autoMap = new Map<string, number>()
    auto.forEach((p, i) => {
      autoMap.set(p.userId, roundMoney(base + (i === 0 ? rem : 0)))
    })

    return participants.map((p) => ({
      userId: p.userId,
      shareAmount:
        p.value != null && !Number.isNaN(Number(p.value))
          ? roundMoney(Number(p.value))
          : autoMap.get(p.userId) || 0,
    }))
  }
  if (splitType === 'percentage') {
    const shares = participants.map((p) => ({
      userId: p.userId,
      shareAmount: roundMoney((total * Number(p.value || 0)) / 100),
    }))
    const sum = roundMoney(shares.reduce((s, x) => s + x.shareAmount, 0))
    const remainder = roundMoney(total - sum)
    if (shares.length && Math.abs(remainder) >= 0.01) {
      shares[0].shareAmount = roundMoney(shares[0].shareAmount + remainder)
    }
    return shares
  }
  const totalShares = participants.reduce((s, p) => s + Number(p.value || 0), 0) || 1
  const shares = participants.map((p) => ({
    userId: p.userId,
    shareAmount: roundMoney((total * Number(p.value || 0)) / totalShares),
  }))
  const sum = roundMoney(shares.reduce((s, x) => s + x.shareAmount, 0))
  const remainder = roundMoney(total - sum)
  if (shares.length && Math.abs(remainder) >= 0.01) {
    shares[0].shareAmount = roundMoney(shares[0].shareAmount + remainder)
  }
  return shares
}

export function expenseStatusForUser(
  exp: GroupExpense,
  myId: string
): { kind: 'owe' | 'owed' | 'none' | 'settled'; amount: number; label: string } {
  const inSplit =
    (exp.expense_participants || []).some((p) => p.user_id === myId) ||
    (exp.expense_payments || []).some((p) => p.user_id === myId)
  if (!inSplit) return { kind: 'none', amount: 0, label: 'No payment required' }

  const left = participantRemaining(exp, myId)
  const owedToMe = payerStillOwed(exp, myId)
  if (left > 0.01) return { kind: 'owe', amount: left, label: `You owe ₹${left.toFixed(2)}` }
  if (owedToMe > 0.01) return { kind: 'owed', amount: owedToMe, label: `You get back ₹${owedToMe.toFixed(2)}` }
  return { kind: 'settled', amount: 0, label: 'Settled for you' }
}

export function computeTiffinBalances(
  members: { user_id: string; name: string }[],
  meals: TiffinMeal[],
  settlements: { from_user_id: string; to_user_id: string; amount: number }[]
): MemberBalance[] {
  const map = new Map<string, MemberBalance>()
  for (const m of members) {
    map.set(m.user_id, { userId: m.user_id, name: m.name, paid: 0, owed: 0, net: 0 })
  }

  for (const meal of meals) {
    for (const c of meal.tiffin_contributions || []) {
      const bal = map.get(c.user_id)
      if (bal) bal.paid = roundMoney(bal.paid + Number(c.amount))
    }
    const consumers = (meal.tiffin_attendance || []).filter((a) => a.consumed)
    const totalHeads = consumers.reduce((s, a) => s + 1 + (a.guest_count || 0), 0)
    if (totalHeads === 0 || Number(meal.total_cost) <= 0) continue
    const perHead = Number(meal.total_cost) / totalHeads
    for (const a of consumers) {
      const bal = map.get(a.user_id)
      if (bal) bal.owed = roundMoney(bal.owed + roundMoney(perHead * (1 + (a.guest_count || 0))))
    }
  }

  for (const s of settlements) {
    const from = map.get(s.from_user_id)
    const to = map.get(s.to_user_id)
    if (from) from.paid = roundMoney(from.paid + Number(s.amount))
    if (to) to.owed = roundMoney(to.owed + Number(s.amount))
  }

  for (const bal of map.values()) bal.net = roundMoney(bal.paid - bal.owed)
  return Array.from(map.values())
}

export function sumOwedToMe(balances: MemberBalance[], myId: string) {
  const mine = balances.find((b) => b.userId === myId)
  return mine && mine.net > 0 ? mine.net : 0
}

export function sumIOwe(balances: MemberBalance[], myId: string) {
  const mine = balances.find((b) => b.userId === myId)
  return mine && mine.net < 0 ? Math.abs(mine.net) : 0
}
