'use client'

import { useState, useTransition } from 'react'
import { resendAdmin2FACode, verifyAdmin2FACode } from '@/actions/auth'
import { ArrowLeft, ShieldCheck } from 'lucide-react'

export default function TwoFactorPanel({
  maskedEmail,
  onBack,
}: {
  maskedEmail?: string
  onBack: () => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setInfo(null)
    startTransition(async () => {
      // On success the action redirects to /admin
      const res = await verifyAdmin2FACode(code)
      if (res?.error) {
        setError(res.error)
        setCode('')
      }
    })
  }

  const handleResend = () => {
    setError(null)
    setInfo(null)
    startTransition(async () => {
      const res = await resendAdmin2FACode()
      if (res.error) {
        setError(res.error)
      } else {
        setInfo('A new code has been sent to your email.')
      }
    })
  }

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-xl font-bold text-ink">Two-Factor Verification</h2>
        <p className="text-ink/60 mt-1 text-sm">
          Enter the 6-digit code sent to {maskedEmail || 'your admin email'}.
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

      <form onSubmit={handleSubmit} className="space-y-5">
        <input
          id="admin-2fa-code"
          name="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          placeholder="6-digit code"
          className="w-full px-4 py-2.5 rounded-xl border border-cream-line bg-cream-deep text-ink text-center tracking-[0.4em] placeholder:tracking-normal placeholder:text-ink/30 focus:outline-none focus:ring-2 focus:ring-gold/40 focus:border-gold transition-all duration-200"
        />

        <button
          type="submit"
          disabled={pending || code.length !== 6}
          className="w-full py-2.5 px-4 bg-gradient-to-r from-gold to-gold-light text-black font-semibold rounded-xl shadow-md shadow-gold/20 hover:shadow-lg hover:shadow-gold/30 hover:from-gold-light hover:to-gold-light focus:outline-none focus:ring-2 focus:ring-gold/40 disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-200 flex items-center justify-center gap-2"
        >
          {pending ? (
            <div className="w-5 h-5 border-2 border-black/30 border-t-black rounded-full animate-spin" />
          ) : (
            <>
              <ShieldCheck className="w-4.5 h-4.5" />
              Verify &amp; Continue
            </>
          )}
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={handleResend}
          className="w-full text-sm text-gold hover:text-gold-light disabled:opacity-60 transition-colors"
        >
          Didn&apos;t get a code? Send a new one
        </button>
      </form>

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
