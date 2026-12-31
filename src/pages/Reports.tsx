import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FileText } from 'lucide-react'
import { eachDayOfInterval, endOfMonth, format, isWithinInterval, parseISO, startOfMonth, subMonths } from 'date-fns'
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import toast from 'react-hot-toast'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { cn, downloadCSV, formatCurrency, formatDate } from '@/lib/utils'
import type { PersonalTransaction } from '@/types/database'
import { PageLoader } from '@/components/ui/Loading'

export function Reports() {
  const { user, profile } = useAuth()
  const [loading, setLoading] = useState(true)
  const [txs, setTxs] = useState<PersonalTransaction[]>([])
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'))

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    const { data } = await supabase
      .from('personal_transactions')
      .select('*, expense_categories(*)')
      .eq('user_id', user.id)
      .order('transaction_date', { ascending: false })
    setTxs((data as PersonalTransaction[]) || [])
    setLoading(false)
  }, [user])

  useEffect(() => {
    load()
  }, [load])

  const monthRange = useMemo(() => {
    const [y, m] = month.split('-').map(Number)
    const ref = new Date(y, m - 1, 1)
    return { start: startOfMonth(ref), end: endOfMonth(ref), ref }
  }, [month])

  const filtered = useMemo(() => {
    return txs.filter((t) =>
      isWithinInterval(parseISO(t.transaction_date), { start: monthRange.start, end: monthRange.end })
    )
  }, [txs, monthRange])

  const income = filtered.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
  const expense = filtered.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
  const net = income - expense

  const previous = useMemo(() => {
    const ref = subMonths(monthRange.ref, 1)
    const start = startOfMonth(ref)
    const end = endOfMonth(ref)
    const rows = txs.filter((t) => isWithinInterval(parseISO(t.transaction_date), { start, end }))
    const prevIncome = rows.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
    const prevExpense = rows.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
    return { income: prevIncome, expense: prevExpense, label: format(ref, 'MMM yyyy') }
  }, [txs, monthRange])

  const byCategory = useMemo(() => {
    const map = new Map<string, { name: string; value: number; color: string }>()
    for (const t of filtered.filter((x) => x.type === 'expense')) {
      const name = t.expense_categories?.name || 'Other'
      const color = t.expense_categories?.color || '#94a3b8'
      const cur = map.get(name) || { name, value: 0, color }
      cur.value += Number(t.amount)
      map.set(name, cur)
    }
    return Array.from(map.values()).sort((a, b) => b.value - a.value)
  }, [filtered])

  const byPayment = useMemo(() => {
    const map = new Map<string, number>()
    for (const t of filtered.filter((x) => x.type === 'expense')) {
      const name = (t.payment_method || 'other').toUpperCase()
      map.set(name, (map.get(name) || 0) + Number(t.amount))
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [filtered])

  const daily = useMemo(() => {
    return eachDayOfInterval({ start: monthRange.start, end: monthRange.end }).map((day) => {
      const key = format(day, 'yyyy-MM-dd')
      const dayTx = filtered.filter((t) => t.transaction_date === key)
      return {
        day: format(day, 'd'),
        income: dayTx.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0),
        expense: dayTx.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0),
      }
    })
  }, [filtered, monthRange])

  const largest = useMemo(() => {
    return filtered
      .filter((t) => t.type === 'expense')
      .slice()
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 5)
  }, [filtered])

  const exportCSV = () => {
    if (filtered.length === 0) {
      toast.error('Nothing to export for this month')
      return
    }
    downloadCSV(
      `hisaab-${month}.csv`,
      filtered.map((t) => ({
        date: t.transaction_date,
        type: t.type,
        category: t.expense_categories?.name || '',
        amount: t.amount,
        payment_method: t.payment_method,
        notes: t.notes || '',
      }))
    )
    toast.success('CSV downloaded')
  }

  const exportPDF = () => {
    if (filtered.length === 0) {
      toast.error('Nothing to export for this month')
      return
    }
    const doc = new jsPDF()
    doc.setFontSize(16)
    doc.text(`Hisaab Report — ${month}`, 14, 18)
    doc.setFontSize(11)
    doc.text(`${profile?.full_name || ''} · Income ${formatCurrency(income)} · Expense ${formatCurrency(expense)}`, 14, 26)
    autoTable(doc, {
      startY: 32,
      head: [['Date', 'Type', 'Category', 'Amount', 'Notes']],
      body: filtered.map((t) => [
        t.transaction_date,
        t.type,
        t.expense_categories?.name || '',
        String(t.amount),
        t.notes || '',
      ]),
    })
    doc.save(`hisaab-${month}.pdf`)
    toast.success('PDF downloaded')
  }

  if (loading) return <PageLoader />

  const spentTotal = byCategory.reduce((s, d) => s + d.value, 0)
  const expenseChange = previous.expense === 0
    ? null
    : ((expense - previous.expense) / previous.expense) * 100

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6 sm:space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Reports & Analytics</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Personal income, spending and category share</p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="month"
          className="input sm:!w-auto sm:min-w-[11rem]"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          aria-label="Month"
        />
        <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:flex">
          <button type="button" className="btn-secondary" onClick={exportCSV}>
            <Download className="h-4 w-4" /> CSV
          </button>
          <button type="button" className="btn-secondary" onClick={exportPDF}>
            <FileText className="h-4 w-4" /> PDF
          </button>
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl bg-brand-700 text-white shadow-card dark:bg-brand-800">
        <div className="px-5 pt-5 sm:px-6">
          <p className="text-sm font-medium text-white/80">Net · {format(monthRange.ref, 'MMMM yyyy')}</p>
          <p className="mt-1 truncate text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{formatCurrency(net)}</p>
          <p className="mt-1 text-xs text-white/75">
            {filtered.length} {filtered.length === 1 ? 'transaction' : 'transactions'}
            {expenseChange !== null && (
              <> · spending {expenseChange > 0 ? 'up' : 'down'} {Math.abs(Math.round(expenseChange))}% vs {previous.label}</>
            )}
          </p>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-px bg-white/10">
          <div className="bg-brand-700 px-5 py-3 dark:bg-brand-800">
            <dt className="text-xs text-white/75">Income</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums">{formatCurrency(income)}</dd>
          </div>
          <div className="bg-brand-700 px-5 py-3 dark:bg-brand-800">
            <dt className="text-xs text-white/75">Expenses</dt>
            <dd className="mt-0.5 text-base font-semibold tabular-nums">{formatCurrency(expense)}</dd>
          </div>
        </dl>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <CompareCard label={`Income vs ${previous.label}`} current={income} previous={previous.income} tone="get" />
        <CompareCard label={`Spending vs ${previous.label}`} current={expense} previous={previous.expense} tone="owe" />
      </div>

      <section className="card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Daily spending</h2>
          <p className="flex items-center gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-600" /> Income</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-600" /> Expense</span>
          </p>
        </div>
        {filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">No transactions in this month</p>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={daily} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-slate-200 dark:stroke-slate-700" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} interval={4} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} width={40} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v: number) => formatCurrency(v)} />
              <Bar dataKey="income" name="Income" fill="#1f7552" radius={[4, 4, 0, 0]} />
              <Bar dataKey="expense" name="Expense" fill="#e11d48" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold">Where money went</h2>
          {byCategory.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No spending in this month</p>
          ) : (
            <ul className="mt-4 space-y-3.5">
              {byCategory.map((d) => {
                const pct = spentTotal ? Math.round((d.value / spentTotal) * 100) : 0
                return (
                  <li key={d.name}>
                    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: d.color }} />
                        <span className="truncate font-medium">{d.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">
                        {formatCurrency(d.value)}
                        <span className="ml-2 text-xs text-slate-400">{pct}%</span>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: d.color }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold">Paid with</h2>
          {byPayment.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No spending in this month</p>
          ) : (
            <ul className="mt-4 space-y-3.5">
              {byPayment.map((d) => {
                const pct = expense ? Math.round((d.value / expense) * 100) : 0
                return (
                  <li key={d.name}>
                    <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium">{d.name}</span>
                      <span className="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">
                        {formatCurrency(d.value)}
                        <span className="ml-2 text-xs text-slate-400">{pct}%</span>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="px-4 py-3.5 sm:px-5">
          <h2 className="text-base font-semibold">Largest expenses</h2>
        </div>
        {largest.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">No expenses in this month</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {largest.map((t) => {
              const category = t.expense_categories?.name || 'Uncategorized'
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                    style={{ background: t.expense_categories?.color || '#64748b' }}
                  >
                    {category.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{t.notes?.trim() || category}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {category} · {formatDate(t.transaction_date)}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                    −{formatCurrency(Number(t.amount))}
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

function CompareCard({
  label, current, previous, tone,
}: {
  label: string
  current: number
  previous: number
  tone: 'get' | 'owe'
}) {
  const delta = current - previous
  return (
    <div className="card p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{formatCurrency(current)}</p>
      <p className={cn(
        'mt-1 text-xs font-medium',
        delta === 0 ? 'text-slate-500' : tone === 'get'
          ? (delta > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')
          : (delta > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')
      )}>
        {delta === 0 ? 'Same as last month' : `${delta > 0 ? '+' : '−'}${formatCurrency(Math.abs(delta))} vs last month`}
      </p>
    </div>
  )
}
