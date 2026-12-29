import { format, parseISO } from 'date-fns'
import { HandCoins, Pencil } from 'lucide-react'
import { DetailLine, MemberAvatar } from '@/components/ledger/Ledger'
import { expenseStatusForUser, participantRemaining } from '@/lib/calculations'
import { money } from '@/lib/ledger'
import { cn } from '@/lib/utils'
import type { GroupExpense, PersonPairBalance } from '@/types/database'

/** One split. Amounts are shown only to people in it, and only its creator can edit. */
export function SplitSheet({ expense, myId, nameOf, onMarkPaid, onEdit }: {
  expense: GroupExpense
  myId: string
  nameOf: (id: string) => string
  onMarkPaid: () => void
  onEdit: () => void
}) {
  const parts = expense.expense_participants || []
  const payers = expense.expense_payments || []
  const share = parts.find((p) => p.user_id === myId)
  const iPaid = payers.some((p) => p.user_id === myId)
  const iAmIn = !!share || iPaid
  const status = expenseStatusForUser(expense, myId)
  const cleared = parts.filter((p) => participantRemaining(expense, p.user_id) <= 0.01).length
  const you = (id: string) => (id === myId ? 'You' : nameOf(id))

  return (
    <div className="space-y-5">
      <dl className="divide-y divide-slate-100 dark:divide-slate-800">
        <DetailLine label="Date" value={format(parseISO(expense.expense_date), 'EEE, d MMM yyyy')} />
        <DetailLine label="Paid by" value={payers.map((p) => you(p.user_id)).join(', ') || 'Not recorded'} />
        <DetailLine label="Added by" value={you(expense.created_by)} />
        {iAmIn && <DetailLine label="Total" value={money(Number(expense.amount))} strong />}
        {iAmIn && <DetailLine label="Your share" value={money(Number(share?.share_amount || 0))} strong />}
        {status.kind === 'owe' && <DetailLine label="Left to pay" value={<span className="text-rose-700 dark:text-rose-400">{money(status.amount)}</span>} strong />}
        {status.kind === 'owed' && <DetailLine label="You will get" value={<span className="text-emerald-700 dark:text-emerald-400">{money(status.amount)}</span>} strong />}
        {expense.notes && <DetailLine label="Notes" value={expense.notes} />}
      </dl>
      {!iAmIn && <p className="text-sm text-slate-500">You are not in this split, so the amount is hidden.</p>}

      <div>
        <h3 className="mb-2 text-sm font-semibold">
          {parts.length} {parts.length === 1 ? 'person' : 'people'}{iAmIn ? ` · ${cleared} cleared` : ''}
        </h3>
        <ul className="space-y-2">
          {parts.map((p) => (
            <li key={p.id} className="flex items-center gap-3 text-sm">
              <MemberAvatar name={nameOf(p.user_id)} size="sm" />
              <span className="min-w-0 flex-1 truncate">{you(p.user_id)}</span>
              {/* Only the person waiting for the money sees who is still pending */}
              {(iPaid || p.user_id === myId) && (
                participantRemaining(expense, p.user_id) > 0.01
                  ? <span className="font-medium text-amber-700 dark:text-amber-400">Pending</span>
                  : <span className="font-medium text-emerald-700 dark:text-emerald-400">Cleared</span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {(status.kind === 'owe' || expense.created_by === myId) && (
        <div className="flex gap-2">
          {expense.created_by === myId && (
            <button type="button" className="btn-secondary flex-1 !py-3" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit</button>
          )}
          {status.kind === 'owe' && (
            <button type="button" className="btn-primary flex-1 !py-3" onClick={onMarkPaid}>Mark paid</button>
          )}
        </div>
      )}
    </div>
  )
}

export function PersonSheet({ person, expenses, myId, onSettle, onOpen }: {
  person: PersonPairBalance
  expenses: GroupExpense[]
  myId: string
  onSettle: () => void
  onOpen: (e: GroupExpense) => void
}) {
  const open = Math.abs(person.net) > 0.01
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <MemberAvatar name={person.name} url={person.avatarUrl} size="lg" />
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {!open ? 'Nothing pending between you' : person.net > 0 ? 'You will get' : 'You need to pay'}
          </p>
          {open && (
            <p className={cn('text-3xl font-bold tabular-nums', person.net > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400')}>
              {money(Math.abs(person.net))}
            </p>
          )}
        </div>
      </div>
      {open && (
        <button type="button" className="btn-primary w-full !py-3" onClick={onSettle}>
          <HandCoins className="h-4 w-4" /> Settle up with {person.name.split(' ')[0]}
        </button>
      )}
      <div>
        <h3 className="mb-1 text-sm font-semibold">Open splits together</h3>
        {expenses.length === 0 ? (
          <p className="text-sm text-slate-500">No open splits</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {expenses.map((e) => {
              const st = expenseStatusForUser(e, myId)
              return (
                <li key={e.id}>
                  <button type="button" onClick={() => onOpen(e)} className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{e.title}</span>
                      <span className="text-xs text-slate-500">{format(parseISO(e.expense_date), 'd MMM yyyy')}</span>
                    </span>
                    <span className={cn('shrink-0 font-semibold', st.kind === 'owe' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')}>
                      {st.kind === 'owe' ? `Pay ${money(st.amount)}` : st.kind === 'owed' ? `Get ${money(st.amount)}` : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
