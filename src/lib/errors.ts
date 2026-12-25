/** supabase-js rejects with plain PostgrestError/FunctionsError objects that
 * are NOT `instanceof Error`, so `err instanceof Error ? err.message : ...`
 * silently drops the real reason. This reads .message from either shape and
 * strips a backend "SOME_CODE: " prefix so the user sees plain text. */
export function errorMessage(err: unknown): string | undefined {
  if (!err) return undefined
  let message: string | undefined
  if (typeof err === 'string') message = err
  else if (err instanceof Error) message = err.message
  else if (typeof err === 'object') {
    const m = (err as { message?: unknown }).message
    if (typeof m === 'string') message = m
  }
  if (!message) return undefined
  const plain = message.replace(/^[A-Z][A-Z0-9_]{3,}:\s*/, '')
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(errorMessage(err) ?? 'Something went wrong')
}
