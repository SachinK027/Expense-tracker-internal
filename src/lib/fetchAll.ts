const PAGE = 500

type Page = PromiseLike<{ data: unknown; error: { message: string } | null }>

/**
 * Loads every row page by page. Supabase silently cuts long results short, which makes balances wrong.
 * The query must have a stable order (finish with .order('id')).
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => Page
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) return { data: [], error }
    const batch = (data as T[] | null) || []
    rows.push(...batch)
    if (batch.length < PAGE) return { data: rows, error: null }
  }
}
