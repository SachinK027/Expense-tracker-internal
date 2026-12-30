import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Users } from 'lucide-react'
import toast from 'react-hot-toast'
import { format, parseISO } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { computeMyPairBalances, expenseStatusForUser, resolveGroup } from '@/lib/calculations'
import { fetchAllRows } from '@/lib/fetchAll'
import { currentMonth, money, sortLedger, type LedgerItem } from '@/lib/ledger'
import { formatCurrency, inviteLink } from '@/lib/utils'
import type { ExpenseGroup, GroupExpense, GroupMember, PersonPairBalance, Settlement } from '@/types/database'
import { PageLoader } from '@/components/ui/Loading'
import { EmptyState } from '@/components/ui/EmptyState'
import { Modal } from '@/components/ui/Modal'
import {
  BalanceKpis, DueList, KpiGrid, LedgerHeader, LedgerHistory, LedgerList, LedgerTabs, MobileActions, MonthPicker, PageActions, Section, TextButton,
} from '@/components/ledger/Ledger'
import { GroupExpenseForm } from './GroupExpenseForm'
import { SettlementForm } from './SettlementForm'
import { MarkPaidForm } from './MarkPaidForm'
import { PersonSheet, SplitSheet } from './GroupSheets'

type Tab = 'overview' | 'balances' | 'history' | 'members'

export function GroupDetail() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [group, setGroup] = useState<ExpenseGroup | null>(null)
  const [members, setMembers] = useState<GroupMember[]>([])
  const [expenses, setExpenses] = useState<GroupExpense[]>([])
  const [settlements, setSettlements] = useState<Settlement[]>([])
  const [tab, setTab] = useState<Tab>('overview')
  const [month, setMonth] = useState(currentMonth())
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<GroupExpense | null>(null)
  const [settleOpen, setSettleOpen] = useState(false)
  const [markPaidExpense, setMarkPaidExpense] = useState<GroupExpense | null>(null)
  const [openSplitId, setOpenSplitId] = useState<string | null>(null)
  const [person, setPerson] = useState<PersonPairBalance | null>(null)
  const [settlePrefill, setSettlePrefill] = useState<{ fromId?: string; toId?: string; amount?: number } | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    const [{ data: g }, { data: mem }, expRes, setRes] = await Promise.all([
      supabase.from('expense_groups').select('*').eq('id', id).single(),
      supabase.from('group_members').select('*, profiles(*)').eq('group_id', id),
      fetchAllRows<GroupExpense>((from, to) =>
        supabase
          .from('group_expenses')
          .select('*, expense_payments(*), expense_participants(*), expense_repayments(*)')
          .eq('group_id', id)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllRows<Settlement>((from, to) =>
        supabase
          .from('settlements')
          .select('*')
          .eq('group_id', id)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to)
      ),
    ])
    setGroup(g as ExpenseGroup | null)
    setMembers((mem as GroupMember[]) || [])
    if (expRes.error || setRes.error) {
      // Never show balances worked out from partial data
      toast.error('Could not load all splits. Please refresh.')
    } else {
      setExpenses(expRes.data.map((e) => ({ ...e, expense_repayments: e.expense_repayments || [] })))
      setSettlements(setRes.data)
    }
    setLoading(false)
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!id) return
    const channel = supabase
      .channel(`group-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_expenses', filter: `group_id=eq.${id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements', filter: `group_id=eq.${id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expense_repayments', filter: `group_id=eq.${id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members', filter: `group_id=eq.${id}` }, () => load())
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [id, load])

  const memberMeta = useMemo(
    () =>
      members.map((m) => ({
        user_id: m.user_id,
        name: m.profiles?.full_name || m.profiles?.email || 'Member',
        avatarUrl: m.profiles?.avatar_url,
      })),
    [members]
  )

  /** Splits with settle-up payments applied. Use `expenses` only when editing the saved record. */
  const resolved = useMemo(() => resolveGroup(expenses, settlements), [expenses, settlements])

  const pairs = useMemo(() => {
    if (!user) return []
    return computeMyPairBalances(user.id, memberMeta, resolved)
  }, [user, memberMeta, resolved])

  const owedByYou = pairs.filter((p) => p.net < -0.01)
  const owedToYou = pairs.filter((p) => p.net > 0.01)
  const totalOwedByYou = owedByYou.reduce((s, p) => s + Math.abs(p.net), 0)
  const totalOwedToYou = owedToYou.reduce((s, p) => s + p.net, 0)
  const nameOf = (uid: string) => memberMeta.find((m) => m.user_id === uid)?.name || 'Someone'
  // Same numbers as "You owe" / "Owed to you", and only this user's own payments
  const suggestions = user
    ? [...owedByYou, ...owedToYou].map((p) => ({
        from: p.net < 0 ? user.id : p.userId,
        to: p.net < 0 ? p.userId : user.id,
        amount: Math.abs(p.net),
      }))
    : []


  const myId = user?.id || ''

  const history = useMemo(() => {
    const names = new Map(memberMeta.map((m) => [m.user_id, m.name]))
    const who = (uid: string) => (uid === myId ? 'You' : names.get(uid) || 'Someone')
    const items: LedgerItem[] = resolved.expenses.map((e) => {
      const parts = e.expense_participants || []
      const share = parts.find((p) => p.user_id === myId)
      const involved = !!share || (e.expense_payments || []).some((p) => p.user_id === myId)
      const st = expenseStatusForUser(e, myId)
      const payers = (e.expense_payments || []).map((p) => who(p.user_id)).join(', ') || who(e.created_by)
      return {
        id: e.id,
        date: e.expense_date,
        createdAt: e.created_at || '',
        kind: 'split',
        mine: involved || e.created_by === myId,
        title: e.title,
        detail: `${payers} paid${involved ? ` ${money(Number(e.amount))}` : ''} · ${parts.length} ${parts.length === 1 ? 'person' : 'people'}`,
        searchText: `${parts.map((p) => who(p.user_id)).join(' ')} ${e.notes || ''}`,
        amount: involved ? Number(share?.share_amount || 0) : null,
        note: !involved ? 'Not in this' : st.kind === 'owe' ? `Pay ${money(st.amount)}` : st.kind === 'owed' ? `Get ${money(st.amount)}` : 'Settled',
        tone: st.kind === 'owe' ? 'owe' : st.kind === 'owed' ? 'get' : 'plain',
        onOpen: () => setOpenSplitId(e.id),
        people: [...new Set([...parts.map((p) => p.user_id), ...(e.expense_payments || []).map((p) => p.user_id)])],
      }
    })
    const payment = (p: { id: string; from_user_id: string; to_user_id: string; amount: number; created_at: string }, date: string, detail: string): LedgerItem => {
      const sent = p.from_user_id === myId
      const mine = sent || p.to_user_id === myId
      return {
        id: p.id,
        date,
        createdAt: p.created_at || '',
        kind: 'payment',
        mine,
        title: `${who(p.from_user_id)} paid ${p.to_user_id === myId ? 'you' : who(p.to_user_id)}`,
        detail,
        amount: mine ? Number(p.amount) : null,
        note: sent ? 'Sent' : mine ? 'Received' : 'Hidden',
        tone: mine && !sent ? 'get' : 'plain',
        people: [p.from_user_id, p.to_user_id],
      }
    }
    for (const s of settlements) items.push(payment(s, s.settlement_date, s.notes ? `Settle up · ${s.notes}` : 'Settle up'))
    // Saved "Mark paid" payments; other members' ones stay private
    for (const e of expenses) {
      for (const r of e.expense_repayments || []) {
        if (r.from_user_id === myId || r.to_user_id === myId) items.push(payment(r, r.payment_date, `For ${e.title}`))
      }
    }
    return sortLedger(items)
  }, [memberMeta, myId, resolved, settlements, expenses])

  const kpis = useMemo(() => {
    let share = 0, splits = 0, upfront = 0, sent = 0, received = 0, toPay = 0, toGet = 0
    for (const e of expenses) {
      if (!e.expense_date.startsWith(month)) continue
      const mine = (e.expense_participants || []).find((p) => p.user_id === myId)
      if (mine) { share += Number(mine.share_amount); splits++ }
      for (const p of e.expense_payments || []) if (p.user_id === myId) upfront += Number(p.amount)
    }
    for (const i of history) {
      if (i.kind !== 'payment' || !i.mine || !i.date.startsWith(month)) continue
      if (i.tone === 'get') received += i.amount || 0
      else sent += i.amount || 0
    }
    for (const e of resolved.expenses) {
      const kind = expenseStatusForUser(e, myId).kind
      if (kind === 'owe') toPay++
      if (kind === 'owed') toGet++
    }
    return [
      { label: 'Your share', value: money(share), hint: `from ${splits} split${splits === 1 ? '' : 's'}` },
      { label: 'Bills you paid', value: money(upfront), hint: 'for everyone in the split' },
      { label: 'You paid back', value: money(sent), hint: `${money(received)} received` },
      { label: 'Open splits now', value: String(toPay + toGet), hint: `${toPay} to pay · ${toGet} to get` },
    ]
  }, [expenses, history, resolved, month, myId])

  const toPay = resolved.expenses
    .map((expense) => ({ expense, status: expenseStatusForUser(expense, myId) }))
    .filter((x) => x.status.kind === 'owe')

  const copyInvite = async () => {
    if (!group) return
    await navigator.clipboard.writeText(
      `Join my Hisaab group "${group.name}"\nCode: ${group.invite_code}\n${inviteLink(group.invite_code, 'group')}`
    )
    toast.success('Invite copied')
  }

  const openSettleFor = (p: PersonPairBalance) => {
    if (!user) return
    if (p.net < -0.01) setSettlePrefill({ fromId: user.id, toId: p.userId, amount: Math.abs(p.net) })
    else if (p.net > 0.01) setSettlePrefill({ fromId: p.userId, toId: user.id, amount: p.net })
    else setSettlePrefill(null)
    setSettleOpen(true)
  }

  const openAdd = () => setExpenseOpen(true)
  const openSettle = () => {
    const pending = [...owedByYou, ...owedToYou]
    if (pending.length === 1) openSettleFor(pending[0])
    else { setSettlePrefill(null); setSettleOpen(true) }
  }

  if (loading || (group && group.id !== id)) return <PageLoader />
  if (!group) {
    return (
      <div className="card p-8 text-center">
        <p>Group not found</p>
        <Link to="/groups" className="btn-primary mt-4 inline-flex">Back</Link>
      </div>
    )
  }

  const openSplit = resolved.expenses.find((e) => e.id === openSplitId)
  const recent = history.filter((i) => i.mine).slice(0, 5)

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-24 lg:pb-8">
      <LedgerHeader
        backTo="/groups" backLabel="All groups" name={group.name} description={group.description}
        memberCount={members.length} accent="green" onInvite={copyInvite}
      />
      <BalanceKpis
        owe={totalOwedByYou}
        owed={totalOwedToYou}
        oweHint={owedByYou.length ? `${owedByYou.length} ${owedByYou.length === 1 ? 'person' : 'people'}` : 'You owe nobody'}
        owedHint={owedToYou.length ? `${owedToYou.length} ${owedToYou.length === 1 ? 'person' : 'people'}` : 'Nobody owes you'}
      />
      <PageActions accent="green" addLabel="New split" onAdd={openAdd} onSettle={openSettle} />
      <LedgerTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'balances', label: 'Balances' },
          { key: 'history', label: 'History' },
          { key: 'members', label: 'Members' },
        ]}
      />

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <MonthPicker month={month} onChange={setMonth} />
            <KpiGrid items={kpis} />
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <div className="space-y-6">
              {toPay.length > 0 && (
                <Section
                  title="Splits you need to pay"
                  action={toPay.length > 5 && <TextButton accent="green" onClick={() => { setMonth(''); setTab('history') }}>See all {toPay.length}</TextButton>}
                >
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {toPay.slice(0, 5).map(({ expense, status }) => (
                      <li key={expense.id} className="flex items-center gap-3 px-4 py-3">
                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpenSplitId(expense.id)}>
                          <span className="block truncate font-medium">{expense.title}</span>
                          <span className="block truncate text-sm text-slate-500 dark:text-slate-400">
                            {format(parseISO(expense.expense_date), 'd MMM')} · to {(expense.expense_payments || []).filter((p) => p.user_id !== myId).map((p) => nameOf(p.user_id)).join(', ')}
                          </span>
                        </button>
                        <span className="font-semibold tabular-nums">{money(status.amount)}</span>
                        <button type="button" className="btn-secondary !px-3 !py-2" onClick={() => setMarkPaidExpense(expense)}>Mark paid</button>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
            </div>
            <Section title="Latest" action={<TextButton accent="green" onClick={() => setTab('history')}>See all</TextButton>}>
              <LedgerList items={recent} empty="No splits yet. Add the first one." />
            </Section>
          </div>
        </div>
      )}

      {tab === 'balances' && (
        <div className="space-y-6">
          {pairs.length === 0 ? (
            <div className="card"><EmptyState icon={Users} title="Invite members" description="Balances appear once people join and split" /></div>
          ) : (
            <>
              <Section title="Owed by you" hint="People you still need to pay. Tap to see the history.">
                <DueList
                  people={owedByYou.map((p) => ({ userId: p.userId, name: p.name, avatarUrl: p.avatarUrl, amount: Math.abs(p.net), count: p.unpaidExpenseCount }))}
                  tone="owe"
                  countLabel={(n) => (n === 0 ? 'Balance open' : n === 1 ? '1 unpaid split' : `${n} unpaid splits`)}
                  empty="You don't owe anyone"
                  onOpen={(p) => setPerson(pairs.find((x) => x.userId === p.userId) || null)}
                />
              </Section>
              <Section title="Owed to you" hint="People who still need to pay you. Tap to see the history.">
                <DueList
                  people={owedToYou.map((p) => ({ userId: p.userId, name: p.name, avatarUrl: p.avatarUrl, amount: p.net, count: p.unpaidExpenseCount }))}
                  tone="get"
                  countLabel={(n) => (n === 0 ? 'Balance open' : n === 1 ? '1 unpaid split' : `${n} unpaid splits`)}
                  empty="Nobody owes you"
                  onOpen={(p) => setPerson(pairs.find((x) => x.userId === p.userId) || null)}
                />
              </Section>
            </>
          )}
        </div>
      )}

      {tab === 'history' && <LedgerHistory items={history} month={month} onMonth={setMonth} searchHint="Search name or note" />}

      {tab === 'members' && (
        <Section title="Everyone in this group" hint="Tap a person to see the history with them">
          {pairs.length === 0
            ? <EmptyState icon={Users} title="Only you so far" description="Tap Invite to share the group code" />
            : <MemberRows people={pairs} onOpen={setPerson} />}
        </Section>
      )}

      <MobileActions accent="green" addLabel="New split" onAdd={openAdd} onSettle={openSettle} />

      <Modal
        open={expenseOpen || !!editingExpense}
        onClose={() => { setExpenseOpen(false); setEditingExpense(null) }}
        title={editingExpense ? 'Edit split' : 'New split'}
        size="lg"
      >
        <GroupExpenseForm
          key={editingExpense?.id || 'new'}
          groupId={group.id}
          groupName={group.name}
          members={members}
          initial={editingExpense}
          onDone={() => { setExpenseOpen(false); setEditingExpense(null); setTab('history'); load() }}
        />
      </Modal>

      <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title="Settle up">
        {suggestions.length > 0 && !settlePrefill && (
          <div className="mb-4 rounded-2xl border border-brand-100 dark:border-brand-900 bg-brand-50/50 dark:bg-brand-950/30 p-3 space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300 mb-2">Suggested</p>
            {suggestions.map((s, i) => (
              <button
                key={i}
                type="button"
                className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm hover:bg-white dark:hover:bg-slate-800"
                onClick={() => setSettlePrefill({ fromId: s.from, toId: s.to, amount: s.amount })}
              >
                <span>{nameOf(s.from)} → {nameOf(s.to)}</span>
                <span className="font-semibold">{formatCurrency(s.amount)}</span>
              </button>
            ))}
          </div>
        )}
        <SettlementForm
          groupId={group.id}
          groupName={group.name}
          members={members}
          prefill={settlePrefill || undefined}
          onDone={() => { setSettleOpen(false); setSettlePrefill(null); load() }}
        />
      </Modal>

      <Modal open={!!markPaidExpense} onClose={() => setMarkPaidExpense(null)} title={`Mark paid · ${markPaidExpense?.title || ''}`}>
        {markPaidExpense && (
          <MarkPaidForm
            expense={markPaidExpense}
            members={members}
            groupName={group.name}
            onDone={() => { setMarkPaidExpense(null); load() }}
          />
        )}
      </Modal>

      <Modal open={!!openSplit} onClose={() => setOpenSplitId(null)} title={openSplit?.title || 'Split'}>
        {openSplit && (
          <SplitSheet
            expense={openSplit}
            myId={myId}
            nameOf={nameOf}
            onMarkPaid={() => { setOpenSplitId(null); setMarkPaidExpense(openSplit) }}
            onEdit={() => { setOpenSplitId(null); setEditingExpense(expenses.find((e) => e.id === openSplit.id) || null) }}
          />
        )}
      </Modal>

      <Modal open={!!person} onClose={() => setPerson(null)} title={person?.name || 'Member'}>
        {person && (
          <PersonSheet
            person={person}
            onSettle={() => { openSettleFor(person); setPerson(null) }}
            history={(
              <div className="overflow-hidden rounded-2xl border border-slate-100 dark:border-slate-800">
                <LedgerList
                  items={history.filter((i) => i.mine && i.people?.includes(person.userId)).slice(0, 40).map((i) => ({
                    ...i,
                    onOpen: i.onOpen ? () => { setPerson(null); i.onOpen?.() } : undefined,
                  }))}
                  empty="No history with this person yet"
                />
              </div>
            )}
          />
        )}
      </Modal>
    </div>
  )
}

function MemberRows({ people, onOpen }: { people: PersonPairBalance[]; onOpen: (p: PersonPairBalance) => void }) {
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800">
      {people.map((p) => (
        <DueList
          key={p.userId}
          people={[{ userId: p.userId, name: p.name, avatarUrl: p.avatarUrl, amount: Math.abs(p.net), count: 0 }]}
          tone={p.net < -0.01 ? 'owe' : 'get'}
          countLabel={() => (Math.abs(p.net) <= 0.01 ? 'Settled' : p.net < 0 ? 'You need to pay' : 'Will pay you')}
          empty=""
          onOpen={() => onOpen(p)}
        />
      ))}
    </div>
  )
}
