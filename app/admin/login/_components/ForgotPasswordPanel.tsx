'use client'

import { useState, useTransition } from 'react'
import { requestAdminPasswordReset, resetAdminPassword } from '@/actions/adminPasswordReset'
import { ArrowLeft, Eye, EyeOff, KeyRound, Mail } from 'lucide-react'

const inputClass =
  'w-full px-4 py-2.5 rounded-xl border border-cream-line bg-cream-deep text-ink placeholder:text-ink/30 focus:outline-none focus:ring-2 focus:ring-gold/40 focus:border-gold transition-all duration-200'

const buttonClass =
  'w-full py-2.5 px-4 bg-gradient-to-r from-gold to-gold-light text-black font-semibold rounded-xl shadow-md shadow-gold/20 hover:shadow-lg hover:shadow-gold/30 hover:from-gold-light hover:to-gold-light focus:outline-none focus:ring-2 focus:ring-gold/40 disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-200 flex items-center justify-center gap-2'

export default function ForgotPasswordPanel({
  onBack,
  onDone,
}: {
  onBack: () => void
  onDone: () => void
}) {
  const [step, setStep] = useState<'email' | 'reset'>('email')
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [pending, startTransition] = useTransition()

  const sendCode = (targetEmail: string) => {
    setError(null)
    setInfo(null)
    const formData = new FormData()
    formData.set('email', targetEmail)
    startTransition(async () => {
      const res = await requestAdminPasswordReset(formData)
      if (res.error) {
        setError(res.error)
        return
      }
      setStep('reset')
      setInfo('If this email belongs to an admin account, a 6-digit reset code has been sent to it.')
    })
  }

  const handleEmailSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    sendCode(email.trim())
  }

  const handleResetSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    const formData = new FormData(e.currentTarget)
    formData.set('email', email.trim())

    if (formData.get('newPassword') !== formData.get('confirmPassword')) {
      setError('New password and confirm password do not match.')
      return
    }

    startTransition(async () => {
      const res = await resetAdminPassword(formData)
      if (res.error) {
        setError(res.error)
      } else {
        onDone()
      }
    })
  }

  const spinner = (
    <div className="w-5 h-5 border-2 border-black/30 border-t-black rounded-full animate-spin" />
  )

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-xl font-bold text-ink">Reset Password</h2>
        <p className="text-ink/60 mt-1 text-sm">
          {step === 'email'
            ? 'Enter your admin email to receive a reset code.'
            : `Enter the code sent to ${email} and choose a new password.`}
        </p>
      </div>

      {error && (
        <div className="mb-5 p-3 rounded-lg bg-red-950/50 border border-red-900 text-red-400 text-sm">
          {error}
        </div>
      )}
      {info && !error && (
        <div className="mb-5 p-3 rounded-lg bg-green-950/40 border border-green-900 text-green-400 text-sm">
          {info}
        </div>
      )}

      {step === 'email' ? (
        <form onSubmit={handleEmailSubmit} className="space-y-5">
          <div>
            <label htmlFor="reset-email" className="block text-sm font-medium text-ink/80 mb-1.5">
              Email Address
            </label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Admin email"
              className={inputClass}
            />
          </div>
          <button type="submit" disabled={pending} className={buttonClass}>
            {pending ? spinner : (<><Mail className="w-4.5 h-4.5" />Send Reset Code</>)}
          </button>
        </form>
      ) : (
        <form onSubmit={handleResetSubmit} className="space-y-5">
          <div>
            <label htmlFor="reset-otp" className="block text-sm font-medium text-ink/80 mb-1.5">
              Reset Code
            </label>
            <input
              id="reset-otp"
              name="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="6-digit code"
              className={`${inputClass} tracking-[0.3em]`}
            />
          </div>

          {(['newPassword', 'confirmPassword'] as const).map((name) => (
            <div key={name}>
              <label htmlFor={`reset-${name}`} className="block text-sm font-medium text-ink/80 mb-1.5">
                {name === 'newPassword' ? 'New Password' : 'Confirm New Password'}
              </label>
              <div className="relative">
                <input
                  id={`reset-${name}`}
                  name={name}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="At least 8 characters"
                  className={`${inputClass} pr-11`}
                />
                {name === 'newPassword' && (
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/40 hover:text-ink/75 transition-colors"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4.5 h-4.5" /> : <Eye className="w-4.5 h-4.5" />}
                  </button>
                )}
              </div>
            </div>
          ))}

          <button type="submit" disabled={pending} className={buttonClass}>
            {pending ? spinner : (<><KeyRound className="w-4.5 h-4.5" />Reset Password</>)}
          </button>

          <button
            type="button"
            disabled={pending}
            onClick={() => sendCode(email.trim())}
            className="w-full text-sm text-gold hover:text-gold-light disabled:opacity-60 transition-colors"
          >
            Didn&apos;t get a code? Send a new one
          </button>
        </form>
      )}

      <button
        type="button"
        onClick={onBack}
        className="mt-6 w-full flex items-center justify-center gap-1.5 text-sm text-ink/60 hover:text-ink transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to login
      </button>
    </div>
  )
}
