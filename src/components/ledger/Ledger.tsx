import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft, ChevronLeft, ChevronRight, HandCoins, Plus, Search, UserPlus,
} from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { Avatar } from '@/components/ui/Avatar'
import {
  currentMonth, filterLedger, money, monthLabel, shiftMonth,
  type LedgerFilter, type LedgerItem, type LedgerKind,
} from '@/lib/ledger'
import { cn } from '@/lib/utils'

/** Groups are green, tiffin is orange. Everything else is the same on both pages. */
export type Accent = 'green' | 'orange'

const solid: Record<Accent, string> = {
  green: 'bg-brand-700 hover:bg-brand-800 text-white',
  orange: 'bg-orange-700 hover:bg-orange-800 text-white',
}
const linkText: Record<Accent, string> = {
  green: 'text-brand-700 dark:text-brand-300',
  orange: 'text-orange-700 dark:text-orange-300',
}

const avatarColors = [
  'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-100',
  'bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-100',
  'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100',
  'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-100',
  'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-100',
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-100',
]

/** Each person keeps the same colour everywhere, so they are easy to spot */
export function MemberAvatar({ name, url, size }: { name: string; url?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const hash = [...name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7)
  return <Avatar name={name} url={url} size={size} className={cn('shrink-0', !url && avatarColors[hash % avatarColors.length])} />
}

export function LedgerHeader({
  backTo, backLabel, name, description, memberCount, accent, onInvite,
}: {
  backTo: string
  backLabel: string
  name: string
  description?: string | null
  memberCount: number
  accent: Accent
  onInvite: () => void
}) {
  return (
    <header className="flex items-center gap-3">
      <Link to={backTo} aria-label={backLabel} title={backLabel} className="btn-ghost !p-2 -ml-2 shrink-0">
        <ArrowLeft className="h-5 w-5" />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{name}</h1>
        <p className="truncate text-sm text-slate-500 dark:text-slate-400">
          {memberCount} members{description ? ` · ${description}` : ''}
        </p>
      </div>
      <button type="button" onClick={onInvite} className={cn('btn-secondary shrink-0 !px-3', linkText[accent])}>
        <UserPlus className="h-4 w-4" /> Invite
      </button>
    </header>
  )
}

/** Current balance, always on screen. Red is what you still owe; green is what you still get. */
export function BalanceKpis({ owe, owed, oweHint, owedHint }: {
  owe: number
  owed: number
  oweHint: string
  owedHint: string
}) {
  return (
    <dl className="grid grid-cols-2 gap-3">
      <div className="card border-rose-100 p-4 dark:border-rose-900/40">
        <dt className="text-sm font-medium text-rose-700 dark:text-rose-400">Owed by you</dt>
        <dd className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-rose-700 dark:text-rose-400">{money(owe)}</dd>
        <dd className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{oweHint}</dd>
      </div>
      <div className="card border-emerald-100 p-4 dark:border-emerald-900/40">
        <dt className="text-sm font-medium text-emerald-700 dark:text-emerald-400">Owed to you</dt>
        <dd className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">{money(owed)}</dd>
        <dd className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{owedHint}</dd>
      </div>
    </dl>
  )
}

/** Desktop only: on phones the same actions stay at the bottom of the screen */
export function PageActions({ accent, addLabel, onAdd, onSettle }: {
  accent: Accent
  addLabel: string
  onAdd: () => void
  onSettle: () => void
}) {
  return (
    <div className="hidden justify-end gap-2 lg:flex">
      <button type="button" onClick={onSettle} className="btn-secondary">
        <HandCoins className="h-4 w-4" /> Settle up
      </button>
      <button type="button" onClick={onAdd} className={cn('btn', solid[accent])}>
        <Plus className="h-4 w-4" /> {addLabel}
      </button>
    </div>
  )
}

/** On phones the two main actions stay within thumb reach */
export function MobileActions({ accent, addLabel, onAdd, onSettle }: {
  accent: Accent
  addLabel: string
  onAdd: () => void
  onSettle: () => void
}) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-800 dark:bg-surface-dark lg:hidden">
      <button type="button" onClick={onSettle} className="btn-secondary flex-1 !py-3">
        <HandCoins className="h-4 w-4" /> Settle up
      </button>
      <button type="button" onClick={onAdd} className={cn('btn flex-1 !py-3', solid[accent])}>
        <Plus className="h-4 w-4" /> {addLabel}
      </button>
    </div>
  )
}

export function LedgerTabs<T extends string>({ tabs, value, onChange }: {
  tabs: { key: T; label: string }[]
  value: T
  onChange: (t: T) => void
}) {
  return (
    <div role="tablist" className="flex border-b border-slate-200 dark:border-slate-800">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cn(
            '-mb-px flex-1 border-b-2 px-2 py-3 text-sm font-semibold transition sm:flex-none sm:px-5',
            value === t.key
              ? 'border-slate-900 text-slate-900 dark:border-white dark:text-white'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Previous month" className="btn-ghost !p-2" onClick={() => onChange(shiftMonth(month, -1))}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <span className="min-w-[8.5rem] text-center text-base font-semibold">{monthLabel(month)}</span>
        <button type="button" aria-label="Next month" className="btn-ghost !p-2" onClick={() => onChange(shiftMonth(month, 1))}>
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      <button type="button" className="btn-ghost !px-3 !py-2" onClick={() => onChange(month ? '' : currentMonth())}>
        {month ? 'All time' : 'This month'}
      </button>
    </div>
  )
}

export function KpiGrid({ items }: { items: { label: string; value: string; hint: string }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((k) => (
        <div key={k.label} className="card p-4">
          <dt className="text-sm text-slate-600 dark:text-slate-400">{k.label}</dt>
          <dd className="mt-1 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">{k.value}</dd>
          <dd className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{k.hint}</dd>
        </div>
      ))}
    </dl>
  )
}

export interface DuePerson {
  userId: string
  name: string
  avatarUrl?: string | null
  amount: number
  /** Unpaid splits for groups; meals together for tiffin */
  count: number
}

/** People on one side of the balance. Tap a person to see the history with them. */
export function DueList({ people, tone, countLabel, empty, onOpen }: {
  people: DuePerson[]
  tone: 'owe' | 'get'
  countLabel: (n: number) => string
  empty: string
  onOpen: (p: DuePerson) => void
}) {
  if (people.length === 0) return <p className="px-4 py-6 text-center text-sm text-slate-500">{empty}</p>
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {people.map((p) => (
        <li key={p.userId}>
          <button type="button" onClick={() => onOpen(p)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
            <MemberAvatar name={p.name} url={p.avatarUrl} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{p.name}</span>
              <span className="text-sm text-slate-500 dark:text-slate-400">{countLabel(p.count)}</span>
            </span>
            {p.amount > 0.01 && (
              <span className={cn('font-semibold tabular-nums', tone === 'owe' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')}>
                {money(p.amount)}
              </span>
            )}
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function Section({ title, hint, action, children }: {
  title: string
  hint?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section>
      <div className="mb-2 flex items-end justify-between gap-3 px-1">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
          {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="card overflow-hidden">{children}</div>
    </section>
  )
}

export function TextButton({ accent, onClick, children }: { accent: Accent; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn('shrink-0 text-sm font-semibold hover:underline', linkText[accent])}>
      {children}
    </button>
  )
}

const kindColor: Record<LedgerKind, string> = {
  lunch: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  dinner: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200',
  split: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  payment: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
}

function LedgerRow({ item }: { item: LedgerItem }) {
  const date = parseISO(item.date)
  const body = (
    <>
      <span className={cn('flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl', kindColor[item.kind])}>
        <span className="text-base font-bold leading-none tabular-nums">{format(date, 'd')}</span>
        <span className="mt-0.5 text-[11px] font-medium leading-none">{format(date, 'MMM')}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-slate-900 dark:text-white">{item.title}</span>
        <span className="line-clamp-2 text-sm text-slate-500 dark:text-slate-400">{item.detail}</span>
      </span>
      <span className="shrink-0 text-right">
        {item.amount !== null && (
          <span className="block font-semibold tabular-nums text-slate-900 dark:text-white">{money(item.amount)}</span>
        )}
        <span className={cn(
          'block text-xs',
          item.tone === 'owe' && 'font-semibold text-rose-700 dark:text-rose-400',
          item.tone === 'get' && 'font-semibold text-emerald-700 dark:text-emerald-400',
          item.tone === 'plain' && 'text-slate-500 dark:text-slate-400'
        )}>
          {item.note}
        </span>
      </span>
    </>
  )
  const row = 'flex w-full items-center gap-3 px-4 py-3 text-left'
  return item.onOpen ? (
    <button type="button" onClick={item.onOpen} className={cn(row, 'transition hover:bg-slate-50 dark:hover:bg-slate-800/50')}>{body}</button>
  ) : (
    <div className={row}>{body}</div>
  )
}

const PAGE = 60

export function LedgerList({ items, empty }: { items: LedgerItem[]; empty: string }) {
  const [limit, setLimit] = useState(PAGE)
  if (items.length === 0) return <p className="px-4 py-10 text-center text-sm text-slate-500">{empty}</p>

  // Month headings only when the list covers more than one month
  const months: { month: string; items: LedgerItem[] }[] = []
  for (const item of items.slice(0, limit)) {
    const month = item.date.slice(0, 7)
    const last = months[months.length - 1]
    if (last?.month === month) last.items.push(item)
    else months.push({ month, items: [item] })
  }
  const showMonths = items[0].date.slice(0, 7) !== items[items.length - 1].date.slice(0, 7)
  return (
    <>
      {months.map((m) => (
        <div key={m.month}>
          {showMonths && (
            <h3 className="bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">{monthLabel(m.month)}</h3>
          )}
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {m.items.map((i) => <LedgerRow key={i.id} item={i} />)}
          </div>
        </div>
      ))}
      {items.length > limit && (
        <button type="button" className="btn-ghost w-full !rounded-none !py-3" onClick={() => setLimit(limit + PAGE)}>
          Show more ({items.length - limit} left)
        </button>
      )}
    </>
  )
}

const filters: { key: LedgerFilter; label: string }[] = [
  { key: 'mine', label: 'Yours' },
  { key: 'payments', label: 'Payments' },
  { key: 'all', label: 'Everyone' },
]

/** Full history: month, filter, search and one list of meals/splits and payments together */
export function LedgerHistory({ items, month, onMonth, searchHint }: {
  items: LedgerItem[]
  month: string
  onMonth: (m: string) => void
  searchHint: string
}) {
  const [filter, setFilter] = useState<LedgerFilter>('mine')
  const [search, setSearch] = useState('')
  const shown = filterLedger(items, month, filter, search)
  return (
    <div className="space-y-3">
      <MonthPicker month={month} onChange={onMonth} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'rounded-full border px-4 py-2 text-sm font-medium transition',
                filter === f.key
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <label className="relative block sm:w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input !pl-9" placeholder={searchHint} aria-label={searchHint} value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>
      <div className="card overflow-hidden">
        <LedgerList
          key={`${month}|${filter}|${search}`}
          items={shown}
          empty={search ? 'Nothing matches your search' : filter === 'payments' ? 'No payments here' : 'Nothing recorded here'}
        />
      </div>
      <p className="px-1 text-xs text-slate-500 dark:text-slate-400">For meals and splits, the amount on the right is your own share.</p>
    </div>
  )
}

export function DetailLine({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={cn('text-right text-slate-900 dark:text-white', strong && 'text-base font-semibold tabular-nums')}>{value}</dd>
    </div>
  )
}
