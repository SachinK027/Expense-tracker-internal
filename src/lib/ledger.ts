import { addMonths, format, parseISO } from 'date-fns'
import type { TiffinMeal } from '@/types/database'
import { roundMoney } from './utils'

export type LedgerKind = 'lunch' | 'dinner' | 'split' | 'payment'
export type LedgerFilter = 'mine' | 'payments' | 'all'

/** One line in the combined history (a meal, a split or a payment) */
export interface LedgerItem {
  id: string
  date: string
  createdAt: string
  kind: LedgerKind
  /** This user ate, paid, is in the split, or sent/received the payment */
  mine: boolean
  title: string
  detail: string
  /** Everyone in it plus notes, used only by search */
  searchText?: string
  /** null when this user may not see the amount */
  amount: number | null
  note: string
  tone: 'owe' | 'get' | 'plain'
  onOpen?: () => void
}

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** ₹70 or ₹70.50: paise only when there are any */
export function money(n: number) {
  const r = roundMoney(n || 0)
  return Number.isInteger(r) ? whole.format(r) : exact.format(r)
}

/** Same rule as computeTiffinBalances, for one meal and one person */
export function mealShare(meal: TiffinMeal, userId: string) {
  const eaters = (meal.tiffin_attendance || []).filter((a) => a.consumed)
  const heads = eaters.reduce((s, a) => s + 1 + (a.guest_count || 0), 0)
  const mine = eaters.find((a) => a.user_id === userId)
  if (!mine || heads === 0 || Number(meal.total_cost) <= 0) return 0
  return roundMoney((Number(meal.total_cost) / heads) * (1 + (mine.guest_count || 0)))
}

export function currentMonth() {
  return format(new Date(), 'yyyy-MM')
}

export function shiftMonth(month: string, by: number) {
  return format(addMonths(parseISO(`${month || currentMonth()}-01`), by), 'yyyy-MM')
}

export function monthLabel(month: string) {
  return month ? format(parseISO(`${month}-01`), 'MMMM yyyy') : 'All time'
}

export function sortLedger(items: LedgerItem[]) {
  return [...items].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
}

export function filterLedger(items: LedgerItem[], month: string, filter: LedgerFilter, search: string) {
  const q = search.trim().toLowerCase()
  return items.filter(
    (i) =>
      i.date.startsWith(month) &&
      (filter === 'all' || i.mine) &&
      (filter !== 'payments' || i.kind === 'payment') &&
      (!q || `${i.title} ${i.detail} ${i.searchText || ''}`.toLowerCase().includes(q))
  )
}

/** "Chirag", "Chirag and Manish", "Chirag and 2 others" */
export function nameList(names: string[]) {
  if (names.length <= 2) return names.join(' and ')
  return `${names[0]} and ${names.length - 1} others`
}
