'use server'

import { createAdminClient } from '@/lib/supabase/admin'
import { sendTransactionalEmail } from '@/lib/email'
import crypto from 'crypto'

export type AdminResetResult = {
  error?: string
  success?: boolean
}

const OTP_TTL_MS = 10 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000

// Reset codes live in email_otps under a separate key so customer login
// codes and admin reset codes can never be used in place of each other.
function resetKey(email: string) {
  return `admin-reset:${email}`
}

function normalizeEmail(value: FormDataEntryValue | null) {
  return ((value as string) || '').trim().toLowerCase()
}

async function findActiveAdminByEmail(
  adminClient: ReturnType<typeof createAdminClient>,
  email: string
) {
  const { data } = await adminClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('email', email)
    .eq('role', 'admin')
    .maybeSingle()

  if (!data || data.is_active === false) return null
  return data
}

export async function requestAdminPasswordReset(
  formData: FormData
): Promise<AdminResetResult> {
  const email = normalizeEmail(formData.get('email'))
  if (!email) {
    return { error: 'Email is required.' }
  }

  const adminClient = createAdminClient()
  const key = resetKey(email)

  // Throttle repeated requests for the same email
  const { data: recent } = await adminClient
    .from('email_otps')
    .select('created_at')
    .eq('email', key)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (recent && Date.now() - new Date(recent.created_at).getTime() < RESEND_COOLDOWN_MS) {
    return { error: 'Please wait a minute before requesting another code.' }
  }

  const admin = await findActiveAdminByEmail(adminClient, email)
  const otp = crypto.randomInt(100000, 1000000).toString()

  await adminClient.from('email_otps').delete().eq('email', key)
  await adminClient.from('email_otps').delete().lt('expires_at', new Date().toISOString())

  // A record is stored for every requested email (admin or not) so the
  // cooldown above behaves the same either way. For non-admins the code is
  // never sent, and resetAdminPassword re-checks the admin before using it.
  const { error: dbError } = await adminClient.from('email_otps').insert({
    email: key,
    otp,
    expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(),
  })

  // Same response whether or not the email is an admin, so the form
  // cannot be used to discover admin email addresses.
  if (!admin) {
    return { success: true }
  }

  if (dbError) {
    console.error('Admin reset OTP save error:', dbError)
    return { error: 'Failed to generate reset code. Please try again.' }
  }

  try {
    await sendTransactionalEmail({
      to: { email },
      subject: 'Admin Password Reset Code - RAWFLEX',
      htmlContent: `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 32px; border: 1px solid #262926; border-radius: 12px; background-color: #0a0909; text-align: center;">
          <h1 style="color: #EAE6E2; font-size: 26px; font-weight: 800; letter-spacing: 2px; margin: 0 0 24px;">RAWFLEX</h1>
          <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />
          <h2 style="color: #EAE6E2; font-size: 20px; font-weight: bold; margin-bottom: 8px;">Admin Password Reset</h2>
          <p style="color: #EAE6E2; opacity: 0.7; font-size: 14px; line-height: 1.6; margin-top: 0;">
            Use the 6-digit code below to reset your admin dashboard password.
          </p>
          <div style="margin: 32px 0;">
            <div style="display: inline-block; font-size: 34px; font-weight: bold; letter-spacing: 8px; color: #D4A82C; padding: 16px 32px; border: 1.5px solid #D4A82C; border-radius: 10px; background-color: #141614;">
              ${otp}
            </div>
          </div>
          <p style="color: #EAE6E2; opacity: 0.55; font-size: 12px; line-height: 1.5; margin: 24px 0;">
            This code is valid for <strong style="color: #EAE6E2;">10 minutes</strong>.<br />
            If you did not request a password reset, ignore this email and your password will stay the same.
          </p>
          <hr style="border: 0; border-top: 1px solid #262926; margin: 24px 0;" />
          <p style="color: #D4A82C; opacity: 0.8; font-size: 11px; margin: 0;">
            &copy; ${new Date().getFullYear()} RAWFLEX. All rights reserved.
          </p>
        </div>
      `,
    })
  } catch (e: any) {
    console.error('Admin reset email error:', e)
    await adminClient.from('email_otps').delete().eq('email', key)
    return { error: 'Failed to send reset email. Please try again.' }
  }

  return { success: true }
}

export async function resetAdminPassword(
  formData: FormData
): Promise<AdminResetResult> {
  const email = normalizeEmail(formData.get('email'))
  const otp = ((formData.get('otp') as string) || '').trim()
  const newPassword = (formData.get('newPassword') as string) || ''
  const confirmPassword = (formData.get('confirmPassword') as string) || ''

  if (!email || !otp || !newPassword || !confirmPassword) {
    return { error: 'All fields are required.' }
  }
  if (newPassword.length < 8) {
    return { error: 'New password must be at least 8 characters long.' }
  }
  if (newPassword !== confirmPassword) {
    return { error: 'New password and confirm password do not match.' }
  }

  const adminClient = createAdminClient()
  const key = resetKey(email)

  const { data: record } = await adminClient
    .from('email_otps')
    .select('otp, expires_at')
    .eq('email', key)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!record) {
    return { error: 'Invalid or expired code. Please request a new one.' }
  }

  if (new Date(record.expires_at) < new Date()) {
    await adminClient.from('email_otps').delete().eq('email', key)
    return { error: 'Code has expired. Please request a new one.' }
  }

  const expected = Buffer.from(record.otp)
  const actual = Buffer.from(otp)
  const matches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual)

  if (!matches) {
    // One guess per code: a wrong code burns it, which stops brute forcing.
    await adminClient.from('email_otps').delete().eq('email', key)
    return { error: 'Invalid code. Please request a new one.' }
  }

  await adminClient.from('email_otps').delete().eq('email', key)

  const admin = await findActiveAdminByEmail(adminClient, email)
  if (!admin) {
    return { error: 'Invalid or expired code. Please request a new one.' }
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(admin.id, {
    password: newPassword,
  })
  if (updateError) {
    return { error: updateError.message }
  }

  return { success: true }
}
