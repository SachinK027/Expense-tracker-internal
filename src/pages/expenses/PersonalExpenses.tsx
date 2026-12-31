import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Pencil, Plus, Search, Trash2, Wallet } from 'lucide-react'
import toast from 'react-hot-toast'
import { endOfDay, endOfMonth, endOfWeek, format, isWithinInterval, parseISO, startOfDay, startOfMonth, startOfWeek } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { formatCurrency, formatDate, cn } from '@/lib/utils'
import type { Budget, ExpenseCategory, PersonalTransaction } from '@/types/database'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageLoader } from '@/components/ui/Loading'
import { Modal } from '@/components/ui/Modal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { TransactionForm } from './TransactionForm'
import { BudgetForm } from './BudgetForm'
import { CategoryManager } from './CategoryManager'

type Period = 'day' | 'week' | 'month' | 'all'

const periods: { key: Period; label: string }[] = [
  { key: 'day', label: 'Today' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'all', label: 'All' },
]

export function PersonalExpenses() {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [txs, setTxs] = useState<PersonalTransaction[]>([])
  const [categories, setCategories] = useState<ExpenseCategory[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [period, setPeriod] = useState<Period>('month')
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'))
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<PersonalTransaction | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [catOpen, setCatOpen] = useState(false)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    const [y, m] = month.split('-').map(Number)
    const [{ data: txData }, { data: catData }, { data: budData }] = await Promise.all([
      supabase
        .from('personal_transactions')
        .select('*, expense_categories(*)')
        .eq('user_id', user.id)
        .order('transaction_date', { ascending: false }),
      supabase.from('expense_categories').select('*').eq('user_id', user.id).order('name'),
      supabase.from('budgets').select('*, expense_categories(*)').eq('user_id', user.id).eq('year', y).eq('month', m),
    ])
    setTxs((txData as PersonalTransaction[]) || [])
    setCategories((catData as ExpenseCategory[]) || [])
    setBudgets((budData as Budget[]) || [])
    setLoading(false)
  }, [user, month])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    const now = new Date()
    return txs.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false
      if (categoryFilter !== 'all' && t.category_id !== categoryFilter) return false
      if (search) {
        const q = search.toLowerCase()
        const hay = `${t.notes || ''} ${t.expense_categories?.name || ''} ${t.payment_method}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      const d = parseISO(t.transaction_date)
      if (period === 'day') return isWithinInterval(d, { start: startOfDay(now), end: endOfDay(now) })
      if (period === 'week') {
        return isWithinInterval(d, { start: startOfWeek(now, { weekStartsOn: 1 }), end: endOfWeek(now, { weekStartsOn: 1 }) })
      }
      if (period === 'month') {
        const [y, m] = month.split('-').map(Number)
        const ref = new Date(y, m - 1, 1)
        return isWithinInterval(d, { start: startOfMonth(ref), end: endOfMonth(ref) })
      }
      return true
    })
  }, [txs, typeFilter, categoryFilter, search, period, month])

  const income = filtered.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
  const expense = filtered.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
  const balance = income - expense

  const breakdown = useMemo(() => {
    const map = new Map<string, { name: string; value: number; color: string }>()
    for (const t of filtered.filter((x) => x.type === 'expense')) {
      const name = t.expense_categories?.name || 'Uncategorized'
      const color = t.expense_categories?.color || '#94a3b8'
      const cur = map.get(name) || { name, value: 0, color }
      cur.value += Number(t.amount)
      map.set(name, cur)
    }
    return Array.from(map.values()).sort((a, b) => b.value - a.value)
  }, [filtered])

  const budgetUsage = useMemo(() => {
    const [y, m] = month.split('-').map(Number)
    const monthTx = txs.filter((t) => {
      const d = parseISO(t.transaction_date)
      return t.type === 'expense' && d.getFullYear() === y && d.getMonth() + 1 === m
    })
    return budgets.map((b) => {
      const spent = monthTx.filter((t) => t.category_id === b.category_id).reduce((s, t) => s + Number(t.amount), 0)
      const pct = Number(b.amount) > 0 ? (spent / Number(b.amount)) * 100 : 0
      return { ...b, spent, pct, over: spent > Number(b.amount), name: b.expense_categories?.name || 'Category' }
    })
  }, [budgets, txs, month])

  const days = useMemo(() => {
    const groups: { date: string; items: PersonalTransaction[] }[] = []
    for (const t of filtered) {
      const last = groups[groups.length - 1]
      if (last?.date === t.transaction_date) last.items.push(t)
      else groups.push({ date: t.transaction_date, items: [t] })
    }
    return groups
  }, [filtered])

  const handleDelete = async () => {
    if (!deleteId) return
    const { error } = await supabase.from('personal_transactions').delete().eq('id', deleteId)
    if (error) toast.error(error.message)
    else {
      toast.success('Transaction deleted')
      setDeleteId(null)
      load()
    }
  }

  const openAdd = () => {
    setEditing(null)
    setFormOpen(true)
  }

  if (loading) return <PageLoader />

  const spentTotal = breakdown.reduce((s, d) => s + d.value, 0)
  const periodLabel = period === 'day'
    ? 'Today'
    : period === 'week'
      ? 'This week'
      : period === 'all'
        ? 'All time'
        : format(parseISO(`${month}-01`), 'MMMM yyyy')

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-28 sm:space-y-5 lg:pb-8">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">My Expenses</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Income, spending and budgets</p>
        </div>
        <div className="hidden shrink-0 gap-2 lg:flex">
          <button type="button" className="btn-secondary" onClick={() => setCatOpen(true)}>Categories</button>
          <button type="button" className="btn-secondary" onClick={() => setBudgetOpen(true)}>Budgets</button>
          <button type="button" className="btn-primary" onClick={openAdd}><Plus className="h-4 w-4" /> Add</button>
        </div>
      </div>

      <div className="flex gap-2 lg:hidden">
        <button type="button" className="btn-secondary flex-1" onClick={() => setCatOpen(true)}>Categories</button>
        <button type="button" className="btn-secondary flex-1" onClick={() => setBudgetOpen(true)}>Budgets</button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {periods.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={period === p.key}
            onClick={() => setPeriod(p.key)}
            className={cn(
              'rounded-full px-4 py-2 text-sm font-semibold',
              period === p.key
                ? 'bg-brand-700 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-surface-dark-muted dark:text-slate-300 dark:ring-slate-700'
            )}
          >
            {p.label}
          </button>
        ))}
        {period === 'month' && (
          <input
            type="month"
            className="input !w-auto min-w-[10.5rem]"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Month"
          />
        )}
      </div>

      <section className="overflow-hidden rounded-2xl bg-brand-700 text-white shadow-card dark:bg-brand-800">
        <div className="px-5 pt-5 sm:px-6">
          <p className="text-sm font-medium text-white/80">Balance · {periodLabel}</p>
          <p className="mt-1 truncate text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{formatCurrency(balance)}</p>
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

      {budgetUsage.some((b) => b.over) && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <p>Over budget: {budgetUsage.filter((b) => b.over).map((b) => b.name).join(', ')}</p>
        </div>
      )}

      <div className="card p-3 sm:p-4">
        <label className="relative block">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-9" placeholder="Search notes or category" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <select className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)} aria-label="Type">
            <option value="all">All types</option>
            <option value="income">Income</option>
            <option value="expense">Expense</option>
          </select>
          <select className="input" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Category">
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold">Where money went</h2>
          {breakdown.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No spending in this period</p>
          ) : (
            <ul className="mt-4 space-y-3.5">
              {breakdown.map((d) => {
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
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Budgets</h2>
            <button type="button" className="text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => setBudgetOpen(true)}>
              {budgetUsage.length ? 'Edit' : 'Set'}
            </button>
          </div>
          {budgetUsage.length === 0 ? (
            <div className="mt-4 rounded-xl bg-slate-50 px-4 py-5 text-center dark:bg-slate-800/50">
              <Wallet className="mx-auto h-6 w-6 text-slate-400" />
              <p className="mt-2 text-sm font-medium">No budgets yet</p>
              <p className="mt-1 text-xs text-slate-500">Set a monthly limit for a category</p>
            </div>
          ) : (
            <ul className="mt-4 space-y-3.5">
              {budgetUsage.map((b) => (
                <li key={b.id}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate font-medium">{b.name}</span>
                    <span className={cn('shrink-0 tabular-nums', b.over ? 'font-semibold text-rose-700' : 'text-slate-600 dark:text-slate-300')}>
                      {formatCurrency(b.spent)} / {formatCurrency(Number(b.amount))}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div className={cn('h-full rounded-full', b.over ? 'bg-rose-500' : 'bg-brand-600')} style={{ width: `${Math.min(b.pct, 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-5">
          <h2 className="text-base font-semibold">History</h2>
          <p className="text-xs text-slate-500">{filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}</p>
        </div>
        {filtered.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No transactions"
            description="Add your first income or expense"
            action={<button type="button" className="btn-primary" onClick={openAdd}><Plus className="h-4 w-4" /> Add</button>}
          />
        ) : (
          days.map((day) => {
            const daySpend = day.items.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
            const dayIncome = day.items.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
            return (
              <div key={day.date}>
                <div className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-2 dark:bg-slate-800/60 sm:px-5">
                  <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {formatDate(day.date, 'EEE, d MMM yyyy')}
                  </h3>
                  <p className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                    {dayIncome > 0 && <span className="text-emerald-700 dark:text-emerald-400">+{formatCurrency(dayIncome)} </span>}
                    {daySpend > 0 && <span>−{formatCurrency(daySpend)}</span>}
                  </p>
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {day.items.map((t) => {
                    const category = t.expense_categories?.name || 'Uncategorized'
                    return (
                      <li key={t.id} className="px-4 py-3 sm:px-5">
                        <div className="flex items-start gap-3">
                          <span
                            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                            style={{ background: t.expense_categories?.color || '#64748b' }}
                          >
                            {category.slice(0, 2).toUpperCase()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <p className="truncate font-medium">{t.notes?.trim() || category}</p>
                              <p className={cn(
                                'shrink-0 font-semibold tabular-nums',
                                t.type === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                              )}>
                                {t.type === 'income' ? '+' : '−'}{formatCurrency(Number(t.amount))}
                              </p>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <p className="min-w-0 truncate text-xs text-slate-500">
                                {category} · {t.payment_method}
                              </p>
                              <div className="flex shrink-0">
                                <button
                                  type="button"
                                  className="btn-ghost !p-1.5"
                                  aria-label="Edit"
                                  onClick={() => { setEditing(t); setFormOpen(true) }}
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost !p-1.5 text-rose-600"
                                  aria-label="Delete"
                                  onClick={() => setDeleteId(t.id)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })
        )}
      </section>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur dark:border-slate-800 dark:bg-surface-dark/95 lg:hidden">
        <button type="button" className="btn-primary w-full !py-3" onClick={openAdd}>
          <Plus className="h-4 w-4" /> Add income or expense
        </button>
      </div>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? 'Edit transaction' : 'Add transaction'}>
        <TransactionForm categories={categories} initial={editing} onDone={() => { setFormOpen(false); load() }} />
      </Modal>
      <Modal open={budgetOpen} onClose={() => setBudgetOpen(false)} title="Monthly budgets">
        <BudgetForm
          categories={categories.filter((c) => c.type === 'expense')}
          budgets={budgets}
          month={month}
          onDone={() => { setBudgetOpen(false); load() }}
        />
      </Modal>
      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="Categories">
        <CategoryManager categories={categories} onChange={load} />
      </Modal>
      <ConfirmDialog
        open={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete transaction?"
        message="This cannot be undone."
        confirmLabel="Delete"
        danger
      />
    </div>
  )
}
