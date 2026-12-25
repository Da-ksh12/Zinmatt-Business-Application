import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import type { InviteUserInput } from '../../validators/invitations.ts'
import { HttpError } from '../../utils/response.ts'

/**
 * Ties our own `invitations` row (created via the public.create_invitation
 * RPC, which enforces org/org_unit scoping the same way every other
 * privileged RPC in this schema does) to Supabase's real
 * auth.admin.inviteUserByEmail -- the actual mechanism that creates the
 * auth.users row and sends the invite email (via Inbucket locally; a real
 * SMTP provider once one is configured -- see docs/authentication.md).
 * Nothing here fakes account creation or email delivery.
 */
export async function inviteUser(
  userClient: SupabaseClient<Database>,
  serviceClient: SupabaseClient<Database>,
  input: InviteUserInput,
) {
  const { data: invitationRows, error: rpcError } = await userClient.rpc('create_invitation', {
    p_email: input.email,
    p_role: input.role,
    p_org_unit_id: input.org_unit_id ?? null,
  })
  if (rpcError) throw new HttpError(400, rpcError.message)
  const invitation = invitationRows?.[0]
  if (!invitation) throw new HttpError(500, 'Invitation was not created')

  // The raw token exists in plaintext only right here -- carry it through
  // the invite email's own redirect so /accept-invite can call
  // public.accept_invitation(token) once Supabase's link establishes a
  // session, which is the only thing that actually creates the invitee's
  // organization_members row (previously this token was generated then
  // discarded, so no invited user could ever complete onboarding -- found
  // and fixed in Phase 10.6).
  const redirectBase = input.redirect_to?.replace(/\/$/, '') ?? ''
  const redirectTo = `${redirectBase}/accept-invite?token=${encodeURIComponent(invitation.token)}`

  const { data: invited, error: authError } = await serviceClient.auth.admin.inviteUserByEmail(input.email, {
    data: { full_name: input.full_name ?? input.email.split('@')[0] },
    redirectTo,
  })

  if (authError || !invited?.user) {
    // A failed email/auth-user step shouldn't leave a dangling "pending"
    // invitations row with no corresponding account behind it.
    try {
      await serviceClient.from('invitations').update({ status: 'revoked' }).eq('id', invitation.invitation_id)
    } catch {
      // best-effort cleanup only
    }
    throw new HttpError(502, authError?.message ?? 'Failed to create the invited auth user')
  }

  // auth.users insert above already fired app.handle_new_auth_user() and
  // created a `profiles` row defaulted to status='active' -- flip it to
  // 'invited' now that we know this account started as an invite.
  await serviceClient.from('profiles').update({ status: 'invited' }).eq('id', invited.user.id)

  return { invitation_id: invitation.invitation_id, expires_at: invitation.expires_at, auth_user_id: invited.user.id }
}
