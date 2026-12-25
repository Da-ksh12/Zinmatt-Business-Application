// See README.md in this folder.

import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json } from '../_shared/utils/response.ts'

Deno.serve((req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  return json(
    { error: 'telephony-webhook is not implemented yet.', reason: 'No telephony provider selected. See README.md.' },
    501,
  )
})
