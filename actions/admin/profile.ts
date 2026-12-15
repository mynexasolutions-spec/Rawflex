'use server'

import { requireAdmin } from '@/lib/adminAuth'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createSignedRawflexSession, rawflexSessionCookieNames } from '@/lib/auth/session'

export type ProfileActionResult = {
  error?: string
  success?: boolean
}

type AdminClient = Extract<Awaited<ReturnType<typeof requireAdmin>>, { ok: true }>['adminClient']

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function getAdminProfile() {
  const admin = await requireAdmin()
  if (admin.ok === false) {
    return null
  }
  const supabase = admin.adminClient

  // Fetch the logged-in admin's profile
  const { data: adminProfile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', admin.userId)
    .maybeSingle()

  return adminProfile || {
    id: '',
    email: '',
    full_name: 'Admin',
    phone: '+91 87964 59447'
  }
}

export async function updateAdminProfile(
  formData: FormData
): Promise<ProfileActionResult> {
  const admin = await requireAdmin()
  if (admin.ok === false) return { error: admin.error }
  const supabase = admin.adminClient

  const fullName = formData.get('fullName') as string
  const phone = formData.get('phone') as string

  if (!fullName) {
    return { error: 'Full Name is required.' }
  }

  // Email is changed separately via changeAdminEmail (needs password check)
  const { error } = await supabase
    .from('profiles')
    .update({
      full_name: fullName,
      phone
    })
    .eq('id', admin.userId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/admin/settings/profile')
  return { success: true }
}

/**
 * Checks the admin's current password using a throwaway client, so the
 * admin's existing session cookies are not touched.
 */
async function verifyAdminPassword(
  adminClient: AdminClient,
  userId: string,
  password: string
): Promise<{ email: string } | { error: string }> {
  const { data: userRes, error: userError } = await adminClient.auth.admin.getUserById(userId)
  const email = userRes?.user?.email
  if (userError || !email) {
    return { error: 'Could not load admin account.' }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    return { error: 'Supabase is not configured.' }
  }

  const verifier = createSupabaseClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await verifier.auth.signInWithPassword({ email, password })
  if (error) {
    return { error: 'Current password is incorrect.' }
  }
  await verifier.auth.signOut({ scope: 'local' }).catch(() => {})

  return { email }
}

export async function changeAdminPassword(
  formData: FormData
): Promise<ProfileActionResult> {
  const admin = await requireAdmin()
  if (admin.ok === false) return { error: admin.error }

  const currentPassword = (formData.get('currentPassword') as string) || ''
  const newPassword = (formData.get('newPassword') as string) || ''
  const confirmPassword = (formData.get('confirmPassword') as string) || ''

  if (!currentPassword || !newPassword || !confirmPassword) {
    return { error: 'All password fields are required.' }
  }
  if (newPassword.length < 8) {
    return { error: 'New password must be at least 8 characters long.' }
  }
  if (newPassword !== confirmPassword) {
    return { error: 'New password and confirm password do not match.' }
  }
  if (newPassword === currentPassword) {
    return { error: 'New password must be different from the current password.' }
  }

  const verified = await verifyAdminPassword(admin.adminClient, admin.userId, currentPassword)
  if ('error' in verified) return { error: verified.error }

  const { error: updateError } = await admin.adminClient.auth.admin.updateUserById(
    admin.userId,
    { password: newPassword }
  )
  if (updateError) {
    return { error: updateError.message }
  }

  return { success: true }
}

export async function changeAdminEmail(
  formData: FormData
): Promise<ProfileActionResult> {
  const admin = await requireAdmin()
  if (admin.ok === false) return { error: admin.error }

  const newEmail = ((formData.get('newEmail') as string) || '').trim().toLowerCase()
  const currentPassword = (formData.get('currentPassword') as string) || ''

  if (!newEmail || !currentPassword) {
    return { error: 'New email and current password are required.' }
  }
  if (!EMAIL_PATTERN.test(newEmail)) {
    return { error: 'Please enter a valid email address.' }
  }

  const verified = await verifyAdminPassword(admin.adminClient, admin.userId, currentPassword)
  if ('error' in verified) return { error: verified.error }

  if (verified.email.toLowerCase() === newEmail) {
    return { error: 'New email is the same as the current email.' }
  }

  const { data: existingProfile } = await admin.adminClient
    .from('profiles')
    .select('id')
    .eq('email', newEmail)
    .neq('id', admin.userId)
    .maybeSingle()
  if (existingProfile) {
    return { error: 'This email is already used by another account.' }
  }

  // Update the login email (auth) first, then the profile record
  const { error: authError } = await admin.adminClient.auth.admin.updateUserById(
    admin.userId,
    { email: newEmail, email_confirm: true }
  )
  if (authError) {
    return { error: authError.message }
  }

  const { data: profile, error: profileError } = await admin.adminClient
    .from('profiles')
    .update({ email: newEmail })
    .eq('id', admin.userId)
    .select('full_name')
    .maybeSingle()

  if (profileError) {
    // Roll back the auth change so login email and profile stay in sync
    await admin.adminClient.auth.admin.updateUserById(admin.userId, {
      email: verified.email,
      email_confirm: true,
    })
    return { error: profileError.message }
  }

  // Refresh the signed session cookie so it carries the new email
  const cookieStore = await cookies()
  const signed = createSignedRawflexSession({
    id: admin.userId,
    email: newEmail,
    full_name: profile?.full_name || 'Admin',
    role: 'admin',
  })
  const options = {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 30 * 24 * 60 * 60,
  }
  cookieStore.set(rawflexSessionCookieNames.session, signed.payload, options)
  cookieStore.set(rawflexSessionCookieNames.signature, signed.signature, options)

  revalidatePath('/admin/settings/profile')
  return { success: true }
}

export async function getAdmin2FAStatus(): Promise<boolean> {
  const admin = await requireAdmin()
  if (admin.ok === false) return false

  const { data } = await admin.adminClient.auth.admin.getUserById(admin.userId)
  return data?.user?.app_metadata?.admin_2fa_enabled === true
}

export async function setAdmin2FA(
  formData: FormData
): Promise<ProfileActionResult> {
  const admin = await requireAdmin()
  if (admin.ok === false) return { error: admin.error }

  const enabled = formData.get('enabled') === 'true'
  const currentPassword = (formData.get('currentPassword') as string) || ''
  if (!currentPassword) {
    return { error: 'Current password is required.' }
  }

  const verified = await verifyAdminPassword(admin.adminClient, admin.userId, currentPassword)
  if ('error' in verified) return { error: verified.error }

  const { data: userRes, error: userError } = await admin.adminClient.auth.admin.getUserById(admin.userId)
  if (userError || !userRes?.user) {
    return { error: 'Could not load admin account.' }
  }

  // Stored in app_metadata: only the server (service role) can change it
  const { error } = await admin.adminClient.auth.admin.updateUserById(admin.userId, {
    app_metadata: { ...userRes.user.app_metadata, admin_2fa_enabled: enabled },
  })
  if (error) {
    return { error: error.message }
  }

  revalidatePath('/admin/settings/profile')
  return { success: true }
}
