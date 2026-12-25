import { useAsync } from '@/hooks/useAsync'
import { supabase } from '@/lib/supabaseClient'

export type CodedTable = 'students' | 'payments' | 'courses' | 'batches' | 'leads'

/** The readable IDs (STU00001, PAY00001 ...) of the records on screen. What a
 * role may not read is simply left without one. */
export async function fetchRefCodes(table: CodedTable, ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (!supabase) return map
  const list = [...new Set(ids.filter(Boolean))]
  for (let i = 0; i < list.length; i += 150) {
    // deno-lint-ignore no-explicit-any
    const { data } = await (supabase as any).from(table).select('id, ref_code').in('id', list.slice(i, i + 150))
    for (const r of (data ?? []) as { id: string; ref_code: string | null }[]) if (r.ref_code) map.set(r.id, r.ref_code)
  }
  return map
}

export function useRefCodes(table: CodedTable, ids: (string | null | undefined)[]): Map<string, string> {
  const key = [...new Set(ids.filter(Boolean) as string[])].sort().join()
  const { data } = useAsync(() => fetchRefCodes(table, key ? key.split(',') : []), [table, key])
  return data ?? new Map<string, string>()
}
