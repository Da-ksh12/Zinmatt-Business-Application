import { corsHeaders } from './cors.ts'

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Wraps a handler so thrown HttpError/ZodError/Postgres errors all become a
 * consistent { error: string } JSON response instead of leaking a stack trace. */
export function withErrorHandling(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await handler(req)
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ error: err.message }, err.status)
      }
      console.error(err)
      return json({ error: 'Internal server error' }, 500)
    }
  }
}
