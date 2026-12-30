import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { HandCoins, Moon, Plus, Sun } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { computeTiffinBalances, suggestSettlements, sumIOwe, sumOwedToMe } from '@/lib/calculations'
import { fetchAllRows } from '@/lib/fetchAll'
import { currentMonth, mealShare, money, sortLedger, type LedgerItem } from '@/lib/ledger'
import { inviteLink, todayISO } from '@/lib/utils'
import type { TiffinGroup, TiffinMeal, TiffinMember, TiffinSettlement } from '@/types/database'
import { PageLoader } from '@/components/ui/Loading'
import { Modal } from '@/components/ui/Modal'
import {
  BalanceKpis, DueList, KpiGrid, LedgerHeader, LedgerHistory, LedgerList, LedgerTabs, MemberAvatar, MobileActions, MonthPicker, PageActions, Section, TextButton,
  type DuePerson,
} from '@/components/ledger/Ledger'
import { MealForm } from './MealForm'
import { MealSheet } from './MealSheet'
import { TiffinSettlementForm } from './TiffinSettlementForm'

type Tab = 'overview' | 'balances' | 'history' | 'members'

export function TiffinDetail() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [group, setGroup] = useState<TiffinGroup | null>(null)
  const [members, setMembers] = useState<TiffinMember[]>([])
  const [meals, setMeals] = useState<TiffinMeal[]>([])
  const [settlements, setSettlements] = useState<TiffinSettlement[]>([])
  const [tab, setTab] = useState<Tab>('overview')
  const [mealOpen, setMealOpen] = useState(false)
  const [editingMeal, setEditingMeal] = useState<TiffinMeal | null>(null)
  const [openMealId, setOpenMealId] = useState<string | null>(null)
  const [settleOpen, setSettleOpen] = useState(false)
  const [settlePrefill, setSettlePrefill] = useState<{ fromId: string; toId: string; amount: number } | null>(null)
  const [mealType, setMealType] = useState<'lunch' | 'dinner'>('lunch')
  const [month, setMonth] = useState(currentMonth())
  const [person, setPerson] = useState<DuePerson | null>(null)

  const load = useCallback(async () => {
    if (!id) return
    const [{ data: g }, { data: mem }, mealRes, setRes] = await Promise.all([
      supabase.from('tiffin_groups').select('*').eq('id', id).single(),
      supabase.from('tiffin_members').select('*, profiles(*)').eq('tiffin_group_id', id).eq('is_active', true),
      // Balances count every settlement, so every meal must be loaded too
      fetchAllRows<TiffinMeal>((from, to) =>
        supabase
          .from('tiffin_meals')
          .select('*, tiffin_attendance(*), tiffin_contributions(*)')
          .eq('tiffin_group_id', id)
          .order('meal_date', { ascending: false })
          .order('id')
          .range(from, to)
      ),
      fetchAllRows<TiffinSettlement>((from, to) =>
        supabase
          .from('tiffin_settlements')
          .select('*')
          .eq('tiffin_group_id', id)
          .order('settlement_date', { ascending: false })
          .order('id')
          .range(from, to)
      ),
    ])
    setGroup(g as TiffinGroup | null)
    setMembers((mem as TiffinMember[]) || [])
    if (mealRes.error || setRes.error) {
      toast.error('Could not load all meals. Please refresh.')
    } else {
      setMeals(mealRes.data)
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
      .channel(`tiffin-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tiffin_meals', filter: `tiffin_group_id=eq.${id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tiffin_attendance' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tiffin_contributions' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tiffin_settlements', filter: `tiffin_group_id=eq.${id}` }, () => load())
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [id, load])

  const balances = useMemo(() => {
    const list = members.map((m) => ({
      user_id: m.user_id,
      name: m.profiles?.full_name || m.profiles?.email || 'Member',
    }))
    return computeTiffinBalances(list, meals, settlements)
  }, [members, meals, settlements])

  const suggestions = useMemo(() => suggestSettlements(balances), [balances])
  const nameOf = (uid: string) => balances.find((b) => b.userId === uid)?.name || 'Someone'
  const myId = user?.id || ''
  const youOwe = sumIOwe(balances, myId)
  const owedToYou = sumOwedToMe(balances, myId)
  const mySuggestions = useMemo(
    () => suggestions.filter((s) => s.from === myId || s.to === myId),
    [suggestions, myId]
  )
  const mealsTogether = (otherId: string) =>
    meals.filter((m) => {
      const ids = new Set([
        ...(m.tiffin_attendance || []).filter((a) => a.consumed).map((a) => a.user_id),
        ...(m.tiffin_contributions || []).map((c) => c.user_id),
      ])
      return ids.has(myId) && ids.has(otherId)
    }).length
  const avatarOf = (uid: string) => members.find((m) => m.user_id === uid)?.profiles?.avatar_url
  const youPay: DuePerson[] = mySuggestions
    .filter((s) => s.from === myId)
    .map((s) => ({ userId: s.to, name: nameOf(s.to), avatarUrl: avatarOf(s.to), amount: s.amount, count: mealsTogether(s.to) }))
  const payYou: DuePerson[] = mySuggestions
    .filter((s) => s.to === myId)
    .map((s) => ({ userId: s.from, name: nameOf(s.from), avatarUrl: avatarOf(s.from), amount: s.amount, count: mealsTogether(s.from) }))

  const isInvolvedInMeal = (meal: TiffinMeal) => {
    if (!myId) return false
    if (meal.created_by === myId) return true
    if ((meal.tiffin_attendance || []).some((a) => a.user_id === myId && a.consumed)) return true
    if ((meal.tiffin_contributions || []).some((c) => c.user_id === myId)) return true
    return false
  }

  const monthMeals = useMemo(() => meals.filter((m) => m.meal_date.startsWith(month)), [meals, month])

  const memberMonthStats = useMemo(() => {
    return members.map((m) => {
      let ate = 0
      let bought = 0
      let paid = 0
      for (const meal of monthMeals) {
        const att = (meal.tiffin_attendance || []).find((a) => a.user_id === m.user_id)
        if (att?.consumed) ate += 1 + (att.guest_count || 0)
        if (att?.brought_food) bought += 1
        for (const c of meal.tiffin_contributions || []) {
          if (c.user_id === m.user_id) paid += Number(c.amount)
        }
      }
      const bal = balances.find((b) => b.userId === m.user_id)
      return {
        userId: m.user_id,
        name: m.profiles?.full_name || m.profiles?.email || 'Member',
        avatarUrl: m.profiles?.avatar_url,
        ate,
        bought,
        paid,
        net: bal?.net || 0,
      }
    })
  }, [members, monthMeals, balances])

  const today = todayISO()
  const todayMeals = meals.filter((m) => m.meal_date === today)


  const history = useMemo(() => {
    const names = new Map(balances.map((b) => [b.userId, b.name]))
    const who = (uid: string) => (uid === myId ? 'You' : names.get(uid) || 'Someone')
    const items: LedgerItem[] = meals.map((m) => {
      const ate = (m.tiffin_attendance || []).filter((a) => a.consumed)
      const heads = ate.reduce((s, a) => s + 1 + (a.guest_count || 0), 0)
      const iAte = ate.some((a) => a.user_id === myId)
      const paidByMe = (m.tiffin_contributions || []).some((c) => c.user_id === myId)
      const involved = iAte || paidByMe || m.created_by === myId
      const payers = (m.tiffin_contributions || []).map((c) => who(c.user_id)).join(', ') || who(m.created_by)
      return {
        id: m.id,
        date: m.meal_date,
        createdAt: m.created_at || '',
        kind: m.meal_type,
        mine: involved,
        title: m.meal_type === 'lunch' ? 'Lunch' : 'Dinner',
        detail: `${payers} paid${involved ? ` ${money(Number(m.total_cost))}` : ''} · ${heads} tiffin`,
        searchText: `${ate.map((a) => who(a.user_id)).join(' ')} ${m.notes || ''}`,
        amount: involved ? mealShare(m, myId) : null,
        note: iAte ? 'Your share' : involved ? 'You did not eat' : 'Not in this',
        tone: 'plain',
        onOpen: () => setOpenMealId(m.id),
        people: [...new Set([...(m.tiffin_attendance || []).map((a) => a.user_id), ...(m.tiffin_contributions || []).map((c) => c.user_id)])],
      }
    })
    for (const s of settlements) {
      const sent = s.from_user_id === myId
      const mine = sent || s.to_user_id === myId
      items.push({
        id: s.id,
        date: s.settlement_date,
        createdAt: s.created_at || '',
        kind: 'payment',
        mine,
        title: `${who(s.from_user_id)} paid ${s.to_user_id === myId ? 'you' : who(s.to_user_id)}`,
        detail: s.notes ? `Settle up · ${s.notes}` : 'Settle up',
        amount: mine ? Number(s.amount) : null,
        note: sent ? 'Sent' : mine ? 'Received' : 'Hidden',
        tone: mine && !sent ? 'get' : 'plain',
        people: [s.from_user_id, s.to_user_id],
      })
    }
    return sortLedger(items)
  }, [meals, settlements, balances, myId])

  const kpis = useMemo(() => {
    let lunch = 0, dinner = 0, cost = 0, paid = 0, bills = 0, sent = 0, received = 0
    for (const m of monthMeals) {
      const mine = (m.tiffin_attendance || []).find((a) => a.user_id === myId && a.consumed)
      if (mine) {
        const n = 1 + (mine.guest_count || 0)
        if (m.meal_type === 'lunch') lunch += n
        else dinner += n
        cost += mealShare(m, myId)
      }
      const put = (m.tiffin_contributions || []).filter((c) => c.user_id === myId).reduce((s, c) => s + Number(c.amount), 0)
      if (put > 0) { paid += put; bills++ }
    }
    for (const s of settlements) {
      if (!s.settlement_date.startsWith(month)) continue
      if (s.from_user_id === myId) sent += Number(s.amount)
      if (s.to_user_id === myId) received += Number(s.amount)
    }
    const eaten = lunch + dinner
    return [
      { label: 'Your tiffins', value: String(eaten), hint: `${lunch} lunch · ${dinner} dinner` },
      { label: 'Your food cost', value: money(cost), hint: eaten ? `about ${money(Math.round(cost / eaten))} each` : 'nothing eaten' },
      { label: 'You bought food', value: money(paid), hint: `${bills} time${bills === 1 ? '' : 's'}` },
      { label: 'You settled', value: money(sent), hint: `${money(received)} received` },
    ]
  }, [monthMeals, settlements, month, myId])

  const copyInvite = async () => {
    if (!group) return
    await navigator.clipboard.writeText(
      `Join tiffin "${group.name}"\nCode: ${group.invite_code}\n${inviteLink(group.invite_code, 'tiffin')}`
    )
    toast.success('Invite copied')
  }

  const openAdd = (type: 'lunch' | 'dinner' = 'lunch') => { setMealType(type); setMealOpen(true) }
  const prefillFrom = (s: { from: string; to: string; amount: number }) =>
    setSettlePrefill({ fromId: s.from, toId: s.to, amount: s.amount })
  const openSettle = () => {
    if (mySuggestions.length === 1) prefillFrom(mySuggestions[0])
    else setSettlePrefill(null)
    setSettleOpen(true)
  }

  if (loading || (group && group.id !== id)) return <PageLoader />
  if (!group) {
    return (
      <div className="card p-8 text-center">
        <p>Group not found</p>
        <Link to="/tiffin" className="btn-primary mt-4 inline-flex">Back</Link>
      </div>
    )
  }

  const openMeal = meals.find((m) => m.id === openMealId)
  const recent = history.filter((i) => i.mine).slice(0, 5)
  const mostEaten = Math.max(1, ...memberMonthStats.map((m) => m.ate))

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-24 lg:pb-8">
      <LedgerHeader
        backTo="/tiffin" backLabel="All tiffin groups" name={group.name} description={group.description}
        memberCount={members.length} accent="orange" onInvite={copyInvite}
      />
      <BalanceKpis
        owe={youOwe}
        owed={owedToYou}
        oweHint={youPay.length ? `${youPay.length} ${youPay.length === 1 ? 'person' : 'people'}` : 'You owe nobody'}
        owedHint={payYou.length ? `${payYou.length} ${payYou.length === 1 ? 'person' : 'people'}` : 'Nobody owes you'}
      />
      <PageActions accent="orange" addLabel="Add meal" onAdd={() => openAdd()} onSettle={openSettle} />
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
            <Section title="Today">
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {(['lunch', 'dinner'] as const).map((type) => {
                  const list = todayMeals.filter((m) => m.meal_type === type)
                  const Icon = type === 'lunch' ? Sun : Moon
                  return (
                    <li key={type} className="flex items-start gap-3 px-4 py-3">
                      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium capitalize">{type}</p>
                        {list.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">Not added yet</p>}
                        {list.map((m) => (
                          <button key={m.id} type="button" onClick={() => setOpenMealId(m.id)} className="block text-left text-sm text-slate-500 hover:underline dark:text-slate-400">
                            {(m.tiffin_attendance || []).filter((a) => a.consumed).map((a) => (a.user_id === myId ? 'You' : nameOf(a.user_id)) + (a.guest_count ? ` ×${1 + a.guest_count}` : '')).join(', ') || 'Nobody'} ate
                          </button>
                        ))}
                      </div>
                      <button type="button" className="btn-secondary !px-3 !py-2" onClick={() => openAdd(type)}>
                        <Plus className="h-4 w-4" /> {list.length ? 'Add another' : 'Add'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </Section>
            <Section title="Latest" action={<TextButton accent="orange" onClick={() => setTab('history')}>See all</TextButton>}>
              <LedgerList items={recent} empty="No meals yet. When you buy tiffin, add the amount and who ate." />
            </Section>
          </div>
        </div>
      )}

      {tab === 'balances' && (
        <div className="space-y-6">
          <Section title="Owed by you" hint="Who you should pay. Tap to see the meals and payments with them.">
            <DueList
              people={youPay}
              tone="owe"
              countLabel={(n) => (n === 1 ? '1 meal together' : `${n} meals together`)}
              empty="You don't owe anyone"
              onOpen={setPerson}
            />
          </Section>
          <Section title="Owed to you" hint="Who should pay you. Tap to see the meals and payments with them.">
            <DueList
              people={payYou}
              tone="get"
              countLabel={(n) => (n === 1 ? '1 meal together' : `${n} meals together`)}
              empty="Nobody owes you"
              onOpen={setPerson}
            />
          </Section>
        </div>
      )}

      {tab === 'history' && <LedgerHistory items={history} month={month} onMonth={setMonth} searchHint="Search a name" />}

      {tab === 'members' && (
        <div className="space-y-3">
          <MonthPicker month={month} onChange={setMonth} />
          <Section title="Who ate how much">
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {[...memberMonthStats].sort((a, b) => b.ate - a.ate).map((m) => (
                <li key={m.userId} className="flex items-center gap-3 px-4 py-3">
                  <MemberAvatar name={m.name} url={m.avatarUrl} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate font-medium">{m.name}{m.userId === myId ? ' (you)' : ''}</p>
                      <p className="shrink-0 font-semibold tabular-nums">{m.ate} tiffin</p>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-orange-600" style={{ width: `${(m.ate / mostEaten) * 100}%` }} />
                    </div>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      Bought food {m.bought} time{m.bought === 1 ? '' : 's'}{m.userId === myId ? ` · paid ${money(m.paid)}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}

      <MobileActions accent="orange" addLabel="Add meal" onAdd={() => openAdd()} onSettle={openSettle} />

      <Modal
        open={mealOpen || !!editingMeal}
        onClose={() => { setMealOpen(false); setEditingMeal(null) }}
        title={editingMeal ? 'Edit meal' : 'Add meal'}
        size="lg"
      >
        <MealForm
          key={editingMeal?.id || 'new'}
          group={group}
          members={members}
          mealType={mealType}
          initial={editingMeal}
          onDone={() => { setMealOpen(false); setEditingMeal(null); setTab('history'); load() }}
        />
      </Modal>

      <Modal
        open={!!openMeal}
        onClose={() => setOpenMealId(null)}
        title={openMeal?.meal_type === 'dinner' ? 'Dinner' : 'Lunch'}
      >
        {openMeal && (
          <MealSheet
            meal={openMeal}
            myId={myId}
            involved={isInvolvedInMeal(openMeal)}
            nameOf={nameOf}
            onEdit={() => { setOpenMealId(null); setEditingMeal(openMeal) }}
          />
        )}
      </Modal>

      <Modal open={!!person} onClose={() => setPerson(null)} title={person?.name || 'Member'}>
        {person && (
          <TiffinPersonSheet
            person={person}
            direction={youPay.some((p) => p.userId === person.userId) ? 'owe' : 'get'}
            history={history.filter((i) => i.mine && i.people?.includes(person.userId)).slice(0, 40).map((i) => ({
              ...i,
              onOpen: i.onOpen ? () => { setPerson(null); i.onOpen?.() } : undefined,
            }))}
            onSettle={() => {
              const s = mySuggestions.find((x) => x.from === person.userId || x.to === person.userId)
              setPerson(null)
              if (s) prefillFrom(s)
              else setSettlePrefill(null)
              setSettleOpen(true)
            }}
          />
        )}
      </Modal>

      <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title="Settle up">
        {mySuggestions.length > 1 && !settlePrefill && (
          <div className="mb-4 rounded-2xl border border-orange-200 bg-orange-50 p-3 text-sm dark:border-orange-900 dark:bg-orange-950/30">
            <p className="mb-1 px-2 font-semibold">Suggested: tap to fill</p>
            {mySuggestions.map((s) => (
              <button key={`${s.from}${s.to}`} type="button" onClick={() => prefillFrom(s)} className="flex w-full justify-between rounded-xl px-2 py-2 hover:bg-white dark:hover:bg-slate-800">
                <span>{nameOf(s.from)} → {nameOf(s.to)}</span>
                <span className="font-semibold">{money(s.amount)}</span>
              </button>
            ))}
          </div>
        )}
        <TiffinSettlementForm
          key={settlePrefill ? `${settlePrefill.fromId}${settlePrefill.toId}` : 'blank'}
          groupId={group.id}
          members={members}
          prefill={settlePrefill}
          onDone={() => { setSettleOpen(false); setSettlePrefill(null); load() }}
        />
      </Modal>
    </div>
  )
}

function TiffinPersonSheet({ person, direction, history, onSettle }: {
  person: DuePerson
  direction: 'owe' | 'get'
  history: LedgerItem[]
  onSettle: () => void
}) {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <MemberAvatar name={person.name} url={person.avatarUrl} size="lg" />
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">{direction === 'owe' ? 'You need to pay' : 'You will get'}</p>
          <p className={`text-3xl font-bold tabular-nums ${direction === 'owe' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
            {money(person.amount)}
          </p>
          <p className="text-xs text-slate-500">{person.count === 1 ? '1 meal together' : `${person.count} meals together`}</p>
        </div>
      </div>
      <button type="button" className="btn-primary w-full !py-3" onClick={onSettle}>
        <HandCoins className="h-4 w-4" /> Settle up with {person.name.split(' ')[0]}
      </button>
      <div>
        <h3 className="mb-2 text-sm font-semibold">History with {person.name.split(' ')[0]}</h3>
        <div className="overflow-hidden rounded-2xl border border-slate-100 dark:border-slate-800">
          <LedgerList items={history} empty="No meals or payments together yet" />
        </div>
      </div>
    </div>
  )
}
