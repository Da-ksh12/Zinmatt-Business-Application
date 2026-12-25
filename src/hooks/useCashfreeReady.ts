import { useAsync } from '@/hooks/useAsync'
import { supabase } from '@/lib/supabaseClient'

/** Whether an admin has switched Cashfree links on. */
export function useCashfreeReady(): boolean {
  const { data } = useAsync(async () => {
    if (!supabase) return false
    const { data: on } = await supabase.rpc('cashfree_ready')
    return Boolean(on)
  }, [])
  return Boolean(data)
}
