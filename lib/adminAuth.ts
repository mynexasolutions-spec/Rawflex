import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { cookies } from 'next/headers'
import { parseSignedRawflexSession, rawflexSessionCookieNames } from '@/lib/auth/session'

export type AdminAuthResult =
  | { ok: true; userId: string; adminClient: ReturnType<typeof createAdminClient> }
  | { ok: false; error: string }

export async function requireAdmin(): Promise<AdminAuthResult> {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userError } = await supabase.auth.getUser()

    if (userError || !user) {
      console.log('requireAdmin: No authenticated user')
      return { ok: false, error: 'Unauthorized' }
    }

    // Admin access needs the server-signed session cookie, which only the
    // admin login flow (including its 2FA step) issues. A bare Supabase
    // session obtained directly with the password is not enough.
    const cookieStore = await cookies()
    const signedSession = parseSignedRawflexSession(
      cookieStore.get(rawflexSessionCookieNames.session)?.value,
      cookieStore.get(rawflexSessionCookieNames.signature)?.value
    )
    if (!signedSession || signedSession.id !== user.id || signedSession.role !== 'admin') {
      console.log('requireAdmin: Missing signed admin session')
      return { ok: false, error: 'Unauthorized' }
    }

    console.log('requireAdmin: Checking profile for user:', user.id, user.email)

    const adminClient = createAdminClient()
    const { data: profile, error } = await adminClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .maybeSingle()

    if (error) {
      console.error('requireAdmin: Database error:', error)
      return { ok: false, error: 'Unauthorized' }
    }

    if (!profile) {
      console.log('requireAdmin: No profile found for user:', user.id)
      return { ok: false, error: 'Unauthorized' }
    }

    console.log('requireAdmin: Profile found:', profile)

    if (profile.role !== 'admin' || profile.is_active === false) {
      console.log('requireAdmin: User is not admin or inactive:', profile)
      return { ok: false, error: 'Unauthorized' }
    }

    return {
      ok: true,
      userId: user.id,
      adminClient,
    }
  } catch (e: any) {
    console.error('requireAdmin error:', e)
    return { ok: false, error: 'Unauthorized' }
  }
}
