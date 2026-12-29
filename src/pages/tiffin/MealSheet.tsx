import { format, parseISO } from 'date-fns'
import { Pencil } from 'lucide-react'
import { DetailLine, MemberAvatar } from '@/components/ledger/Ledger'
import { mealShare, money } from '@/lib/ledger'
import type { TiffinMeal } from '@/types/database'

/** One meal. Amounts are shown only to people in it, and only its creator can edit. */
export function MealSheet({ meal, myId, involved, nameOf, onEdit }: {
  meal: TiffinMeal
  myId: string
  involved: boolean
  nameOf: (id: string) => string
  onEdit: () => void
}) {
  const ate = (meal.tiffin_attendance || []).filter((a) => a.consumed)
  const heads = ate.reduce((s, a) => s + 1 + (a.guest_count || 0), 0)
  const you = (id: string) => (id === myId ? 'You' : nameOf(id))
  return (
    <div className="space-y-5">
      <dl className="divide-y divide-slate-100 dark:divide-slate-800">
        <DetailLine label="Date" value={format(parseISO(meal.meal_date), 'EEE, d MMM yyyy')} />
        <DetailLine label="Paid by" value={(meal.tiffin_contributions || []).map((c) => you(c.user_id)).join(', ') || 'Not recorded'} />
        {involved && <DetailLine label="Total" value={money(Number(meal.total_cost))} strong />}
        {involved && heads > 0 && <DetailLine label="Per tiffin" value={money(Number(meal.total_cost) / heads)} />}
        {involved && <DetailLine label="Your share" value={money(mealShare(meal, myId))} strong />}
        {meal.notes && <DetailLine label="Notes" value={meal.notes} />}
      </dl>
      {!involved && <p className="text-sm text-slate-500">You are not in this meal, so the amount is hidden.</p>}
      <div>
        <h3 className="mb-2 text-sm font-semibold">Who ate</h3>
        {ate.length === 0 && <p className="text-sm text-slate-500">Nobody marked</p>}
        <ul className="space-y-2">
          {ate.map((a) => (
            <li key={a.id} className="flex items-center gap-3 text-sm">
              <MemberAvatar name={nameOf(a.user_id)} size="sm" />
              <span className="min-w-0 flex-1 truncate">{you(a.user_id)}</span>
              <span className="text-slate-500">{1 + (a.guest_count || 0)} tiffin</span>
            </li>
          ))}
        </ul>
      </div>
      {meal.created_by === myId && (
        <button type="button" className="btn-secondary w-full !py-3" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit meal</button>
      )}
    </div>
  )
}
