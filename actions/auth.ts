'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { createSignedRawflexSession, rawflexSessionCookieNames, signRawflexSessionPayload, type RawflexSession } from '@/lib/auth/session'
import crypto from 'crypto'
import { sendTransactionalEmail } from '@/lib/email'
import { isFirebaseAuthEmulatorEnabled } from '@/lib/firebase/emulator'

export type AuthResult = {
  error?: string
  success?: boolean
  twoFactorRequired?: boolean
  maskedEmail?: string
}

type SupabaseAuthUserWithPhone = {
  id: string
  email?: string | null
  phone?: string | null
}

type FirebaseLookupUser = {
  localId?: string
  phoneNumber?: string
}

type FirebaseLookupResponse = {
  users?: FirebaseLookupUser[]
  error?: {
    message?: string
  }
}

function getErrorDetails(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      cause: error.cause,
    }
  }

  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    return {
      message: record.message,
      code: record.code,
      details: record.details,
      hint: record.hint,
    }
  }

  return { message: String(error) }
}

async function setRawflexSessionCookie(session: RawflexSession) {
  const cookieStore = await cookies()
  const signedSession = createSignedRawflexSession(session)
  const options = {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 30 * 24 * 60 * 60,
  }

  cookieStore.set(rawflexSessionCookieNames.session, signedSession.payload, options)
  cookieStore.set(rawflexSessionCookieNames.signature, signedSession.signature, options)
}

async function clearRawflexSessionCookie() {
  const cookieStore = await cookies()
  const options = {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 0,
  }

  cookieStore.set(rawflexSessionCookieNames.session, '', options)
  cookieStore.set(rawflexSessionCookieNames.signature, '', options)
}

function getPhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '')
}

function getLocalPhoneNumber(phone: string): string {
  const digits = getPhoneDigits(phone)
  return digits.length > 10 ? digits.slice(-10) : digits
}

function getPhoneSearchValues(phone: string): string[] {
  const digits = getPhoneDigits(phone)
  const localPhone = getLocalPhoneNumber(phone)
  const values = new Set<string>([phone, digits, localPhone])

  if (localPhone.length === 10) {
    values.add(`+91${localPhone}`)
    values.add(`91${localPhone}`)
  }

  return Array.from(values).filter(Boolean)
}

function getPhoneOnlyEmail(phone: string): string {
  return `phone-${getPhoneDigits(phone)}@phone.rawflex.local`
}

function isPhoneOnlyEmail(email: string | null | undefined): boolean {
  return Boolean(email?.endsWith('@phone.rawflex.local'))
}

async function findSupabaseAuthUserByPhone(adminAuth: ReturnType<typeof createAdminClient>['auth']['admin'], phoneValues: string[]) {
  let page = 1
  const perPage = 1000

  while (page <= 10) {
    const { data, error } = await adminAuth.listUsers({ page, perPage })
    if (error) {
      throw error
    }

    const users = data.users as SupabaseAuthUserWithPhone[]
    const matchingUser = users.find((user) => {
      const authPhone = user.phone
      return Boolean(authPhone && phoneValues.includes(authPhone))
    })

    if (matchingUser) {
      return matchingUser
    }

    if (data.users.length < perPage) {
      return null
    }

    page += 1
  }

  return null
}

async function getVerifiedFirebasePhoneNumber(firebaseIdToken: string) {
  if (isFirebaseAuthEmulatorEnabled()) {
    const { getFirebaseAdminAuth } = await import('@/lib/firebase/admin')
    const decodedToken = await getFirebaseAdminAuth().verifyIdToken(firebaseIdToken)
    return decodedToken.phone_number || ''
  }

  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY
  if (!apiKey) {
    throw new Error('Firebase API key is not configured.')
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ idToken: firebaseIdToken }),
      cache: 'no-store',
    }
  )

  const result = (await response.json()) as FirebaseLookupResponse

  if (!response.ok || result.error) {
    throw new Error(result.error?.message || 'Firebase token lookup failed.')
  }

  return result.users?.[0]?.phoneNumber || ''
}

export async function login(
  _prevState: AuthResult,
  formData: FormData
): Promise<AuthResult> {
  const supabase = await createClient()
  const adminSupabase = createAdminClient()

  const email = formData.get('email') as string
  const password = formData.get('password') as string

  if (!email || !password) {
    return { error: 'Email and password are required' }
  }

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    return { error: 'Invalid email or password' }
  }

  await clearRawflexSessionCookie()

  const redirectTo = formData.get('redirect_to') as string
  revalidatePath('/', 'layout')
  redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/')
}

export async function register(
  _prevState: AuthResult,
  formData: FormData
): Promise<AuthResult> {
  const supabase = await createClient()

  const fullName = formData.get('full_name') as string
  const email = formData.get('email') as string
  const password = formData.get('password') as string
  const phone = formData.get('phone') as string // optional

  if (!fullName || !email || !password) {
    return { error: 'Full name, email, and password are required' }
  }

  // 1. Create the user using the Admin API to forcefully confirm the email 
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const adminAuth = createAdminClient().auth.admin

  const { data: newUser, error: createError } = await adminAuth.createUser({
    email,
    password,
    email_confirm: true, // Forces immediate verification!
    user_metadata: {
      full_name: fullName,
      phone: phone || '',
      role: 'customer',
    },
  })

  if (createError) {
    if (createError.message.includes('already been registered')) {
      return { error: 'An account with this email already exists' }
    }
    return { error: createError.message }
  }

  // Fallback profile insert in case trigger doesn't exist
  try {
    if (newUser?.user) {
      await supabase.from('profiles').insert({
        id: newUser.user.id,
        email,
        full_name: fullName,
        phone: phone || null,
        role: 'customer',
      })
    }
  } catch (e) {
    // Suppress if trigger handled it
  }

  // 2. Sign in with standard client to establish browser sessions
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (signInError) {
    return { error: 'Account created but failed to log in automatically.' }
  }

  await clearRawflexSessionCookie()

  const redirectTo = formData.get('redirect_to') as string
  revalidatePath('/', 'layout')
  redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/')
}

export async function sendEmailOtp(
  email: string,
  mode: 'LOGIN' | 'REGISTER',
  fullName?: string
): Promise<AuthResult> {
  const supabase = await createClient()
  const adminSupabase = createAdminClient()

  if (!email) {
    return { error: 'Email is required' }
  }

  if (mode === 'LOGIN') {
    const { data: profile } = await adminSupabase
      .from('profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle()

    if (!profile) {
      return { error: 'User does not exist, first create an account' }
    }
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  // Clean old OTPs for this email & clean all expired OTPs globally
  await adminSupabase.from('email_otps').delete().eq('email', email)
  await adminSupabase.from('email_otps').delete().lt('expires_at', new Date().toISOString())

  // Insert OTP record
  const { error: dbError } = await adminSupabase
    .from('email_otps')
    .insert({
      email,
      otp,
      full_name: fullName || null,
      expires_at: expiresAt
    })

  if (dbError) {
    console.error('OTP Save DB Error:', dbError)
    return { error: 'Failed to generate verification code. Please try again.' }
  }

  try {
    await sendTransactionalEmail({
      to: { email },
      subject: 'Your Verification Code - RAWFLEX',
      htmlContent: `
          <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 32px; border: 1px solid #262926; border-radius: 12px; background-color: #0a0909; text-align: center; box-shadow: 0 4px 20px rgba(0,0,0,0.4);">
            <!-- Logo Header -->
            <div style="margin-bottom: 24px;">
              <h1 style="color: #EAE6E2; font-size: 26px; font-weight: 800; letter-spacing: 2px; margin: 0; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;">RAWFLEX</h1>
            </div>

            <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />

            <!-- Message Heading -->
            <h2 style="color: #EAE6E2; font-size: 20px; font-weight: bold; margin-bottom: 8px;">Verification Code</h2>
            <p style="color: #EAE6E2; opacity: 0.7; font-size: 14px; line-height: 1.6; margin-top: 0; max-width: 380px; margin-left: auto; margin-right: auto;">
              Please enter the 6-digit OTP code below to secure your login session.
            </p>

            <!-- OTP Block -->
            <div style="margin: 32px 0;">
              <div style="display: inline-block; font-size: 34px; font-weight: bold; letter-spacing: 8px; color: #D4A82C; padding: 16px 32px; border: 1.5px solid #D4A82C; border-radius: 10px; background-color: #141614;">
                ${otp}
              </div>
            </div>

            <!-- Expiry notice -->
            <p style="color: #EAE6E2; opacity: 0.55; font-size: 12px; line-height: 1.5; margin: 24px 0;">
              This verification code is valid for <strong style="color: #EAE6E2;">10 minutes</strong>.<br />
              If you did not request this verification, please ignore this email.
            </p>

            <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />

            <!-- Footer -->
            <p style="color: #D4A82C; opacity: 0.8; font-size: 11px; margin: 0;">
              &copy; ${new Date().getFullYear()} RAWFLEX. All rights reserved.
            </p>
          </div>
        `,
    })

    return { success: true }
  } catch (e: any) {
    console.error('Email Send Error:', e)
    return { error: 'Failed to send verification email: ' + e.message }
  }
}

export async function verifyEmailOtp(
  email: string,
  otp: string,
  redirectTo?: string,
  fullName?: string,
  phone?: string
): Promise<AuthResult> {
  const supabase = await createClient()
  const adminSupabase = createAdminClient()

  if (!email || !otp) {
    return { error: 'Email and OTP code are required' }
  }

  const { data: records } = await adminSupabase
    .from('email_otps')
    .select('*')
    .eq('email', email)
    .order('created_at', { ascending: false })

  const record = records?.[0]
  if (!record) {
    return { error: 'No OTP requested for this email' }
  }

  if (record.otp !== otp) {
    return { error: 'Invalid OTP code' }
  }

  if (new Date(record.expires_at) < new Date()) {
    await adminSupabase.from('email_otps').delete().eq('email', email)
    return { error: 'OTP has expired. Please request a new one.' }
  }

  // OTP verified, delete it
  await adminSupabase.from('email_otps').delete().eq('email', email)

  // Real Supabase Auth Flow
  const adminAuth = adminSupabase.auth.admin

  // Check profiles table first
  let userExists = false
  const { data: existingProfile } = await adminSupabase
    .from('profiles')
    .select('id')
    .eq('email', email)
    .single()

  if (existingProfile) {
    userExists = true
  }

  if (!userExists) {
    try {
      const { data: userList } = await adminAuth.listUsers()
      const userData = (userList?.users as any[])?.find(u => u.email?.toLowerCase() === email.toLowerCase())
      if (userData) {
        userExists = true
      }
    } catch (e) {
      // user does not exist
    }
  }

  if (!userExists) {
    const nameToUse = fullName || record.full_name || 'Customer'
    const { data: newUser, error: createError } = await adminAuth.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        full_name: nameToUse,
        role: 'customer'
      }
    })

    if (createError) {
      if (createError.message.includes('already been registered') || createError.message.includes('already exists')) {
        // User actually exists, safe to proceed
      } else {
        return { error: 'Failed to create user account: ' + createError.message }
      }
    } else {
      try {
        if (newUser?.user) {
          await adminSupabase.from('profiles').insert({
            id: newUser.user.id,
            email,
            full_name: nameToUse,
            role: 'customer',
            phone: phone || null
          })
        }
      } catch (e) {
        // Silently catch in case database trigger handles it
      }
    }
  }

  // Custom Cookie Auth Session
  const { data: profile } = await adminSupabase
    .from('profiles')
    .select('*')
    .eq('email', email)
    .single()

  let finalProfile = profile
  if (!finalProfile) {
    try {
      const { data: userList } = await adminAuth.listUsers()
      const userData = (userList?.users as any[])?.find(u => u.email?.toLowerCase() === email.toLowerCase())
      if (userData) {
        const nameToUse = fullName || record.full_name || 'Customer'
        const { data: insertedProfile } = await adminSupabase.from('profiles').insert({
          id: userData.id,
          email,
          full_name: nameToUse,
          role: 'customer',
          phone: phone || null
        }).select('*').single()
        finalProfile = insertedProfile
      }
    } catch (e) {
      console.error('Error fetching user fallback:', e)
    }
  }

  if (!finalProfile) {
    return { error: 'Failed to establish user profile session.' }
  }

  await setRawflexSessionCookie({
    id: finalProfile.id,
    email: finalProfile.email,
    full_name: finalProfile.full_name,
    // Customer OTP login never grants an admin session: admins must go
    // through /admin/login (password + optional 2FA).
    role: finalProfile.role === 'admin' ? 'customer' : finalProfile.role
  })

  revalidatePath('/', 'layout')
  if (redirectTo === 'NO_REDIRECT') {
    return { success: true }
  }
  redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/')
}

export async function verifyPhoneOtp(
  firebaseIdToken: string,
  mode: 'LOGIN' | 'REGISTER',
  redirectTo?: string,
  fullName?: string
): Promise<AuthResult> {
  if (!firebaseIdToken) {
    return { error: 'Phone verification token is required' }
  }

  let verifiedPhone = ''

  try {
    verifiedPhone = await getVerifiedFirebasePhoneNumber(firebaseIdToken)
  } catch (error: any) {
    console.error('Firebase phone token verification failed:', error)
    return { error: 'Phone verification failed. Please request a new OTP.' }
  }

  if (!verifiedPhone) {
    return { error: 'Firebase did not return a verified phone number.' }
  }

  const adminSupabase = createAdminClient()
  const adminAuth = adminSupabase.auth.admin
  const phoneValues = getPhoneSearchValues(verifiedPhone)
  const localPhone = getLocalPhoneNumber(verifiedPhone)

  const { data: profiles, error: profileError } = await adminSupabase
    .from('profiles')
    .select('id, email, full_name, role, phone')
    .in('phone', phoneValues)
    .limit(1)

  if (profileError) {
    console.error('Phone profile lookup failed:', getErrorDetails(profileError))
    return { error: 'Unable to check this phone number. Please try again.' }
  }

  let finalProfile = profiles?.[0] || null

  if (mode === 'LOGIN' && !finalProfile) {
    return { error: 'User does not exist, first create an account' }
  }

  if (!finalProfile) {
    const nameToUse = fullName?.trim() || 'Customer'
    let profileEmail = getPhoneOnlyEmail(verifiedPhone)
    const { data: newUser, error: createError } = await adminAuth.createUser({
      email: profileEmail,
      email_confirm: true,
      phone: verifiedPhone,
      phone_confirm: true,
      user_metadata: {
        full_name: nameToUse,
        phone: localPhone,
        role: 'customer',
        login_provider: 'firebase_phone',
      },
    })

    let userId = newUser?.user?.id

    if (createError || !userId) {
      let existingAuthUser = null

      try {
        existingAuthUser = await findSupabaseAuthUserByPhone(adminAuth, phoneValues)
      } catch (lookupError: any) {
        console.error('Phone auth user recovery failed:', getErrorDetails(lookupError))
      }

      if (!existingAuthUser) {
        console.error('Phone auth user creation failed:', createError)
        return { error: createError?.message || 'Failed to create phone account.' }
      }

      userId = existingAuthUser.id
      profileEmail = existingAuthUser.email || profileEmail
    } else {
      profileEmail = newUser.user?.email || profileEmail
    }

    const { data: insertedProfile, error: insertError } = await adminSupabase
      .from('profiles')
      .insert({
        id: userId,
        email: profileEmail,
        full_name: nameToUse,
        phone: localPhone,
        role: 'customer',
      })
      .select('*')
      .single()

    if (insertError || !insertedProfile) {
      console.error('Phone profile creation failed:', getErrorDetails(insertError))
      return { error: insertError?.message || 'Failed to create customer profile.' }
    }

    finalProfile = insertedProfile
  }

  await setRawflexSessionCookie({
    id: finalProfile.id,
    email: finalProfile.email,
    full_name: finalProfile.full_name,
    // Customer OTP login never grants an admin session: admins must go
    // through /admin/login (password + optional 2FA).
    role: finalProfile.role === 'admin' ? 'customer' : finalProfile.role,
  })

  if (redirectTo === 'NO_REDIRECT') {
    return { success: true }
  }
  revalidatePath('/', 'layout')
  redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/')
}

function getAdminEmails(): string[] {
  const emails = process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || ''
  return emails.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
}

export async function adminLogin(
  _prevState: AuthResult,
  formData: FormData
): Promise<AuthResult> {
  const supabase = await createClient()

  const email = formData.get('email') as string
  const password = formData.get('password') as string

  if (!email || !password) {
    return { error: 'Email and password are required' }
  }

  const adminEmails = getAdminEmails()
  const adminPassword = process.env.ADMIN_PASSWORD

  if (adminEmails.length === 0 || !adminPassword) {
    return { error: 'Admin credentials are not configured.' }
  }

  const isAdminEmail = adminEmails.includes(email.toLowerCase())

  let signInRes = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  let data = signInRes.data
  let error = signInRes.error

  let adminClient: any = null
  if (
    error &&
    process.env.NODE_ENV !== 'production' &&
    isAdminEmail &&
    password === adminPassword
  ) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin')
      adminClient = createAdminClient()

      const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { role: 'admin', full_name: 'Admin' }
      })

      if (createError) {
        console.error('Admin auto-seed createUser error:', createError)
      }

      if (!createError && newUser?.user) {
        const retry = await supabase.auth.signInWithPassword({ email, password })
        data = retry.data
        error = retry.error
      }
    } catch (e) {
      console.error('Failed to auto-seed admin user:', e)
    }
  }

  if (error || !data?.user) {
    return { error: error?.message || 'Invalid credentials' }
  }

  const { createAdminClient } = await import('@/lib/supabase/admin')
  const adminDbClient = adminClient || createAdminClient()

  let { data: profile } = await adminDbClient
    .from('profiles')
    .select('*')
    .eq('id', data.user.id)
    .maybeSingle()

  if (isAdminEmail) {
    try {
      if (!profile) {
        const { data: newProfile, error: insertError } = await adminDbClient
          .from('profiles')
          .upsert({
            id: data.user.id,
            email: email.toLowerCase(),
            full_name: 'Admin',
            role: 'admin',
            is_active: true
          }, { onConflict: 'id' })
          .select('*')
          .single()

        if (!insertError) {
          profile = newProfile
        } else {
          console.error('Admin profile upsert failed:', insertError)
          return { error: `Failed to create admin profile: ${insertError.message}` }
        }
      } else if (profile.role !== 'admin' || profile.is_active === false) {
        const { data: updatedProfile, error: updateError } = await adminDbClient
          .from('profiles')
          .update({ role: 'admin', is_active: true })
          .eq('id', data.user.id)
          .select('*')
          .single()

        if (!updateError) {
          profile = updatedProfile
        } else {
          console.error('Admin profile update failed:', updateError)
          return { error: `Failed to update admin profile: ${updateError.message}` }
        }
      }
    } catch (e: any) {
      console.error('Admin profile seed error:', e)
      return { error: `Admin profile error: ${e?.message || 'Unknown error'}` }
    }
  }

  if (!profile || profile.role !== 'admin' || profile.is_active === false) {
    await supabase.auth.signOut()
    await clearRawflexSessionCookie()
    return { error: 'You do not have admin access' }
  }

  if (data.user.app_metadata?.admin_2fa_enabled === true) {
    // Password is correct, but the session is only granted after the
    // emailed code is verified. Drop the Supabase session cookies now so
    // the password step alone cannot be used to reach the dashboard.
    await supabase.auth.signOut({ scope: 'local' })
    await clearRawflexSessionCookie()

    const sendResult = await sendAdmin2FACode(data.user.id, data.user.email || '')
    if (sendResult.error) {
      return { error: sendResult.error }
    }

    await setAdmin2FAPendingCookie(data.user.id)
    return { twoFactorRequired: true, maskedEmail: maskEmail(data.user.email || '') }
  }

  await setRawflexSessionCookie({
    id: data.user.id,
    email: data.user.email,
    full_name: profile.full_name || 'Admin',
    role: 'admin'
  })

  revalidatePath('/admin', 'layout')
  redirect('/admin')
}

// ---------------------------------------------------------------------------
// Admin two-factor authentication (email code)
// ---------------------------------------------------------------------------

const ADMIN_2FA_COOKIE = 'rawflex-admin-2fa'
const ADMIN_2FA_TTL_MS = 10 * 60 * 1000

function admin2FAKey(userId: string) {
  return `admin-2fa:${userId}`
}

function maskEmail(email: string) {
  const [name, domain] = email.split('@')
  if (!name || !domain) return email
  const visible = name.slice(0, Math.min(2, name.length))
  return `${visible}${'*'.repeat(Math.max(1, name.length - visible.length))}@${domain}`
}

async function setAdmin2FAPendingCookie(userId: string) {
  const payload = JSON.stringify({ uid: userId, exp: Date.now() + ADMIN_2FA_TTL_MS })
  const value = `${Buffer.from(payload).toString('base64url')}.${signRawflexSessionPayload(payload)}`
  const cookieStore = await cookies()
  cookieStore.set(ADMIN_2FA_COOKIE, value, {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: ADMIN_2FA_TTL_MS / 1000,
  })
}

async function readAdmin2FAPendingCookie(): Promise<string | null> {
  const cookieStore = await cookies()
  const raw = cookieStore.get(ADMIN_2FA_COOKIE)?.value
  if (!raw) return null

  try {
    const [encoded, signature] = raw.split('.')
    if (!encoded || !signature) return null
    const payload = Buffer.from(encoded, 'base64url').toString('utf8')
    const expected = Buffer.from(signRawflexSessionPayload(payload))
    const actual = Buffer.from(signature)
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null
    }
    const parsed = JSON.parse(payload) as { uid?: string; exp?: number }
    if (!parsed.uid || !parsed.exp || parsed.exp < Date.now()) return null
    return parsed.uid
  } catch {
    return null
  }
}

async function clearAdmin2FAPendingCookie() {
  const cookieStore = await cookies()
  cookieStore.set(ADMIN_2FA_COOKIE, '', { path: '/', maxAge: 0 })
}

async function sendAdmin2FACode(userId: string, email: string): Promise<AuthResult> {
  if (!email) {
    return { error: 'Admin account has no email for two-factor authentication.' }
  }

  const adminSupabase = createAdminClient()
  const key = admin2FAKey(userId)
  const otp = crypto.randomInt(100000, 1000000).toString()

  await adminSupabase.from('email_otps').delete().eq('email', key)
  await adminSupabase.from('email_otps').delete().lt('expires_at', new Date().toISOString())

  const { error: dbError } = await adminSupabase.from('email_otps').insert({
    email: key,
    otp,
    expires_at: new Date(Date.now() + ADMIN_2FA_TTL_MS).toISOString(),
  })
  if (dbError) {
    console.error('Admin 2FA OTP save error:', dbError)
    return { error: 'Failed to generate login code. Please try again.' }
  }

  try {
    await sendTransactionalEmail({
      to: { email },
      subject: 'Admin Login Code - RAWFLEX',
      htmlContent: `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 32px; border: 1px solid #262926; border-radius: 12px; background-color: #0a0909; text-align: center;">
          <h1 style="color: #EAE6E2; font-size: 26px; font-weight: 800; letter-spacing: 2px; margin: 0 0 24px;">RAWFLEX</h1>
          <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />
          <h2 style="color: #EAE6E2; font-size: 20px; font-weight: bold; margin-bottom: 8px;">Admin Login Verification</h2>
          <p style="color: #EAE6E2; opacity: 0.7; font-size: 14px; line-height: 1.6; margin-top: 0;">
            Someone entered the correct password for your admin account. Enter this code to finish signing in.
          </p>
          <div style="margin: 32px 0;">
            <div style="display: inline-block; font-size: 34px; font-weight: bold; letter-spacing: 8px; color: #D4A82C; padding: 16px 32px; border: 1.5px solid #D4A82C; border-radius: 10px; background-color: #141614;">
              ${otp}
            </div>
          </div>
          <p style="color: #EAE6E2; opacity: 0.55; font-size: 12px; line-height: 1.5; margin: 24px 0;">
            This code is valid for <strong style="color: #EAE6E2;">10 minutes</strong>.<br />
            If this wasn't you, change your admin password immediately.
          </p>
          <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />
          <p style="color: #D4A82C; opacity: 0.8; font-size: 11px; margin: 0;">
            &copy; ${new Date().getFullYear()} RAWFLEX. All rights reserved.
          </p>
        </div>
      `,
    })
  } catch (e: any) {
    console.error('Admin 2FA email error:', e)
    await adminSupabase.from('email_otps').delete().eq('email', key)
    return { error: 'Failed to send login code email. Please try again.' }
  }

  return { success: true }
}

export async function resendAdmin2FACode(): Promise<AuthResult> {
  const userId = await readAdmin2FAPendingCookie()
  if (!userId) {
    return { error: 'Your login attempt has expired. Please log in again.' }
  }

  const adminSupabase = createAdminClient()
  const { data: recent } = await adminSupabase
    .from('email_otps')
    .select('created_at')
    .eq('email', admin2FAKey(userId))
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (recent && Date.now() - new Date(recent.created_at).getTime() < 60 * 1000) {
    return { error: 'Please wait a minute before requesting another code.' }
  }

  const { data: userRes } = await adminSupabase.auth.admin.getUserById(userId)
  return sendAdmin2FACode(userId, userRes?.user?.email || '')
}

export async function verifyAdmin2FACode(otp: string): Promise<AuthResult> {
  const userId = await readAdmin2FAPendingCookie()
  if (!userId) {
    return { error: 'Your login attempt has expired. Please log in again.' }
  }

  const code = (otp || '').trim()
  if (!/^\d{6}$/.test(code)) {
    return { error: 'Please enter the 6-digit code.' }
  }

  const adminSupabase = createAdminClient()
  const key = admin2FAKey(userId)

  const { data: record } = await adminSupabase
    .from('email_otps')
    .select('otp, expires_at')
    .eq('email', key)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!record || new Date(record.expires_at) < new Date()) {
    await adminSupabase.from('email_otps').delete().eq('email', key)
    return { error: 'Code has expired. Please request a new one.' }
  }

  const expected = Buffer.from(record.otp)
  const actual = Buffer.from(code)
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    // One guess per code: a wrong code burns it, which stops brute forcing.
    await adminSupabase.from('email_otps').delete().eq('email', key)
    return { error: 'Invalid code. Please request a new one.' }
  }

  await adminSupabase.from('email_otps').delete().eq('email', key)

  // Re-check the account is still an active admin before granting a session
  const [{ data: userRes }, { data: profile }] = await Promise.all([
    adminSupabase.auth.admin.getUserById(userId),
    adminSupabase
      .from('profiles')
      .select('full_name, role, is_active')
      .eq('id', userId)
      .maybeSingle(),
  ])

  if (!userRes?.user || !profile || profile.role !== 'admin' || profile.is_active === false) {
    await clearAdmin2FAPendingCookie()
    return { error: 'You do not have admin access' }
  }

  await clearAdmin2FAPendingCookie()
  await setRawflexSessionCookie({
    id: userId,
    email: userRes.user.email,
    full_name: profile.full_name || 'Admin',
    role: 'admin',
  })

  revalidatePath('/admin', 'layout')
  redirect('/admin')
}

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  await clearRawflexSessionCookie()
  revalidatePath('/', 'layout')
  redirect('/login')
}

export async function logoutForClient(): Promise<AuthResult> {
  const supabase = await createClient()
  await supabase.auth.signOut()
  await clearRawflexSessionCookie()
  revalidatePath('/', 'layout')
  return { success: true }
}

export async function getCurrentUserForClient() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { user: null }
  }

  return {
    user: {
      id: user.id,
      email: isPhoneOnlyEmail(user.email) ? null : user.email || null,
      full_name: (user.user_metadata?.full_name as string | undefined) || null,
      role: (user.user_metadata?.role as string | undefined) || null,
    },
  }
}

export async function getCurrentCustomerProfileForClient() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { profile: null }
  }

  const adminSupabase = createAdminClient()
  const { data: profileData } = await adminSupabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle()

  const { data: addressData } = await adminSupabase
    .from('addresses')
    .select('*')
    .eq('user_id', user.id)
    .order('is_default', { ascending: false })
    .limit(1)
    .maybeSingle()

  const profileEmail = profileData?.email || user.email || ''

  return {
    profile: {
      fullName: profileData?.full_name || user.user_metadata?.full_name || '',
      email: isPhoneOnlyEmail(profileEmail) ? '' : profileEmail,
      phone: addressData?.phone || profileData?.phone || '',
      alternatePhone: addressData?.alternate_phone || '',
      street: addressData?.address_line_1 || '',
      city: addressData?.city || '',
      state: addressData?.state || '',
      zipCode: addressData?.postal_code || '',
    },
  }
}

