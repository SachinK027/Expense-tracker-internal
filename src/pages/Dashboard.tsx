import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, EyeOff } from 'lucide-react'
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { eachDayOfInterval, endOfMonth, format, parseISO, startOfMonth, subDays } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { computeGroupBalances, computeTiffinBalances, sumIOwe, sumOwedToMe } from '@/lib/calculations'
import { fetchAllRows } from '@/lib/fetchAll'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import type { GroupExpense, PersonalTransaction, Settlement, TiffinMeal, TiffinSettlement } from '@/types/database'
import { PageLoader } from '@/components/ui/Loading'

const HIDE_KEY = 'hisaab-hide-amounts'

interface Reminder {
  label: string
  amount: number
  to: string
}

export function Dashboard() {
  const { user, profile } = useAuth()
  const [loading, setLoading] = useState(true)
  const [txs, setTxs] = useState<PersonalTransaction[]>([])
  const [groupOwed, setGroupOwed] = useState(0)
  const [groupOwe, setGroupOwe] = useState(0)
  const [tiffinOwed, setTiffinOwed] = useState(0)
  const [tiffinOwe, setTiffinOwe] = useState(0)
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === '1')

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)

    const { data: txData } = await supabase
      .from('personal_transactions')
      .select('*, expense_categories(*)')
      .eq('user_id', user.id)
      .gte('transaction_date', format(subDays(new Date(), 60), 'yyyy-MM-dd'))
      .order('transaction_date', { ascending: false })

    setTxs((txData as PersonalTransaction[]) || [])

    const { data: gMem } = await supabase.from('group_members').select('group_id').eq('user_id', user.id)
    let gOwed = 0
    let gOwe = 0
    const remind: Reminder[] = []
    for (const gm of gMem || []) {
      const [{ data: members }, { data: expenses }, { data: settlements }, { data: group }] = await Promise.all([
        supabase.from('group_members').select('user_id, profiles(full_name, email)').eq('group_id', gm.group_id),
        fetchAllRows<GroupExpense>((from, to) =>
          supabase.from('group_expenses').select('*, expense_payments(*), expense_participants(*), expense_repayments(*)').eq('group_id', gm.group_id).order('id').range(from, to)
        ),
        fetchAllRows<Settlement>((from, to) =>
          supabase.from('settlements').select('*').eq('group_id', gm.group_id).order('id').range(from, to)
        ),
        supabase.from('expense_groups').select('name').eq('id', gm.group_id).single(),
      ])
      const list = (members || []).map((m) => ({
        user_id: m.user_id,
        name: (m.profiles as { full_name?: string; email?: string } | null)?.full_name
          || (m.profiles as { email?: string } | null)?.email
          || 'Member',
      }))
      const bals = computeGroupBalances(list, expenses, settlements)
      gOwed += sumOwedToMe(bals, user.id)
      gOwe += sumIOwe(bals, user.id)
      const mine = bals.find((b) => b.userId === user.id)
      if (mine && mine.net < -1) {
        remind.push({
          label: `Settle in ${group?.name || 'group'}`,
          amount: Math.abs(mine.net),
          to: `/groups/${gm.group_id}`,
        })
      }
    }
    setGroupOwed(gOwed)
    setGroupOwe(gOwe)

    const { data: tMem } = await supabase
      .from('tiffin_members')
      .select('tiffin_group_id')
      .eq('user_id', user.id)
      .eq('is_active', true)
    let tOwed = 0
    let tOwe = 0
    for (const tm of tMem || []) {
      const [{ data: members }, { data: meals }, { data: settlements }, { data: tg }] = await Promise.all([
        supabase.from('tiffin_members').select('user_id, profiles(full_name, email)').eq('tiffin_group_id', tm.tiffin_group_id).eq('is_active', true),
        fetchAllRows<TiffinMeal>((from, to) =>
          supabase.from('tiffin_meals').select('*, tiffin_attendance(*), tiffin_contributions(*)').eq('tiffin_group_id', tm.tiffin_group_id).order('id').range(from, to)
        ),
        fetchAllRows<TiffinSettlement>((from, to) =>
          supabase.from('tiffin_settlements').select('*').eq('tiffin_group_id', tm.tiffin_group_id).order('id').range(from, to)
        ),
        supabase.from('tiffin_groups').select('name').eq('id', tm.tiffin_group_id).single(),
      ])
      const list = (members || []).map((m) => ({
        user_id: m.user_id,
        name: (m.profiles as { full_name?: string; email?: string } | null)?.full_name
          || (m.profiles as { email?: string } | null)?.email
          || 'Member',
      }))
      const bals = computeTiffinBalances(list, meals, settlements)
      tOwed += sumOwedToMe(bals, user.id)
      tOwe += sumIOwe(bals, user.id)
      const mine = bals.find((b) => b.userId === user.id)
      if (mine && mine.net < -1) {
        remind.push({
          label: `Settle tiffin in ${tg?.name || 'tiffin'}`,
          amount: Math.abs(mine.net),
          to: `/tiffin/${tm.tiffin_group_id}`,
        })
      }
    }
    setTiffinOwed(tOwed)
    setTiffinOwe(tOwe)
    setReminders(remind)
    setLoading(false)
  }, [user])

  useEffect(() => {
    load()
  }, [load])

  const monthTx = useMemo(() => {
    const start = startOfMonth(new Date())
    return txs.filter((t) => parseISO(t.transaction_date) >= start)
  }, [txs])

  const income = monthTx.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
  const expense = monthTx.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
  const balance = income - expense
  const owedToMe = groupOwed + tiffinOwed
  const iOwe = groupOwe + tiffinOwe

  const chartData = useMemo(() => {
    const start = startOfMonth(new Date())
    const end = endOfMonth(new Date())
    return eachDayOfInterval({ start, end }).map((day) => {
      const key = format(day, 'yyyy-MM-dd')
      const dayTx = monthTx.filter((t) => t.transaction_date === key)
      return {
        day: format(day, 'd'),
        income: dayTx.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0),
        expense: dayTx.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0),
      }
    })
  }, [monthTx])

  const show = (n: number) => (hidden ? '••••' : formatCurrency(n))

  const toggleHide = () => {
    const next = !hidden
    setHidden(next)
    localStorage.setItem(HIDE_KEY, next ? '1' : '0')
  }

  if (loading) return <PageLoader />

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6 sm:space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
          Hello, {profile?.full_name?.split(' ')[0] || 'there'}
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{format(new Date(), 'MMMM yyyy')}</p>
      </div>

      <section className="overflow-hidden rounded-2xl bg-brand-700 text-white shadow-card dark:bg-brand-800">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white/80">Personal balance this month</p>
            <p className="mt-1 truncate text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{show(balance)}</p>
          </div>
          <button
            type="button"
            onClick={toggleHide}
            className="rounded-full p-2 text-white/90 hover:bg-white/10"
            aria-label={hidden ? 'Show amounts' : 'Hide amounts'}
          >
            {hidden ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-px bg-white/10 sm:grid-cols-4">
          <HeroStat label="Income" value={show(income)} />
          <HeroStat label="Expenses" value={show(expense)} />
          <HeroStat label="Owed to you" value={show(owedToMe)} />
          <HeroStat label="You owe" value={show(iOwe)} />
        </dl>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <SplitCard title="Groups" to="/groups" owed={groupOwed} owe={groupOwe} show={show} />
        <SplitCard title="Tiffin" to="/tiffin" owed={tiffinOwed} owe={tiffinOwe} show={show} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5 lg:gap-5">
        <section className="card p-4 sm:p-5 lg:col-span-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Monthly spending</h2>
            <p className="flex items-center gap-3 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-600" /> Income</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-600" /> Expense</span>
            </p>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="exp" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#e11d48" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#e11d48" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="inc" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1f7552" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#1f7552" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-slate-200 dark:stroke-slate-700" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} interval={4} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} width={40} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v: number) => (hidden ? '••••' : formatCurrency(v))} />
              <Area type="monotone" dataKey="income" name="Income" stroke="#1f7552" fill="url(#inc)" strokeWidth={2} />
              <Area type="monotone" dataKey="expense" name="Expense" stroke="#e11d48" fill="url(#exp)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </section>

        <section className="card p-4 sm:p-5 lg:col-span-2">
          <h2 className="text-base font-semibold">Settle up</h2>
          {reminders.length === 0 ? (
            <p className="mt-3 rounded-xl bg-brand-50 px-3 py-3 text-sm text-brand-800 dark:bg-brand-950/40 dark:text-brand-200">
              You are all caught up.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {reminders.map((r) => (
                <li key={r.to} className="rounded-xl bg-amber-50 px-3 py-3 dark:bg-amber-950/40">
                  <p className="text-sm font-medium text-amber-950 dark:text-amber-100">{r.label}</p>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <p className="text-base font-semibold tabular-nums text-amber-900 dark:text-amber-200">
                      {hidden ? '••••' : formatCurrency(r.amount)}
                    </p>
                    <Link to={r.to} className="btn-primary shrink-0 !px-3 !py-2 !text-xs">Settle</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-5">
          <h2 className="text-base font-semibold">Recent transactions</h2>
          <Link to="/expenses" className="text-sm font-semibold text-brand-700 dark:text-brand-300">View all</Link>
        </div>
        {txs.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">No personal transactions yet</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {txs.slice(0, 8).map((t) => {
              const category = t.expense_categories?.name || (t.type === 'income' ? 'Income' : 'Expense')
              const title = t.notes?.trim() || category
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                    style={{ background: t.expense_categories?.color || '#64748b' }}
                  >
                    {category.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{title}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {t.notes?.trim() ? `${category} · ` : ''}{formatDate(t.transaction_date)}
                    </span>
                  </span>
                  <span className={cn(
                    'shrink-0 font-semibold tabular-nums',
                    t.type === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                  )}>
                    {hidden ? '••••' : `${t.type === 'income' ? '+' : '−'}${formatCurrency(Number(t.amount))}`}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-brand-700 px-4 py-3 dark:bg-brand-800 sm:px-5">
      <dt className="text-xs text-white/75">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums sm:text-base">{value}</dd>
    </div>
  )
}

function SplitCard({
  title, to, owed, owe, show,
}: {
  title: string
  to: string
  owed: number
  owe: number
  show: (n: number) => string
}) {
  return (
    <Link to={to} className="card block p-4 transition hover:border-brand-200 dark:hover:border-brand-800">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">{title}</p>
        <span className="text-xs font-semibold text-brand-700 dark:text-brand-300">Open</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950/30">
          <p className="text-xs text-emerald-800 dark:text-emerald-300">Owed to you</p>
          <p className="mt-0.5 font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">{show(owed)}</p>
        </div>
        <div className={cn(
          'rounded-xl px-3 py-2',
          owe > 0 ? 'bg-rose-50 dark:bg-rose-950/30' : 'bg-slate-50 dark:bg-slate-800/60'
        )}>
          <p className={cn('text-xs', owe > 0 ? 'text-rose-800 dark:text-rose-300' : 'text-slate-500')}>You owe</p>
          <p className={cn(
            'mt-0.5 font-semibold tabular-nums',
            owe > 0 ? 'text-rose-800 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300'
          )}>
            {show(owe)}
          </p>
        </div>
      </div>
    </Link>
  )
}
