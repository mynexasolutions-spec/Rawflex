'use client'

import { useRef, useState, useTransition } from 'react'
import { setAdmin2FA } from '@/actions/admin/profile'
import { Eye, EyeOff, Lock, ShieldCheck, ShieldOff } from 'lucide-react'

export default function TwoFactorForm({ initialEnabled }: { initialEnabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled)
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  const target = !enabled

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setMessage(null)

    const formData = new FormData(e.currentTarget)
    formData.set('enabled', String(target))

    startTransition(async () => {
      const res = await setAdmin2FA(formData)
      if (res.error) {
        setMessage({ type: 'error', text: res.error })
      } else {
        setEnabled(target)
        setMessage({
          type: 'success',
          text: target
            ? 'Two-factor authentication enabled. A code will be emailed to you at every login.'
            : 'Two-factor authentication disabled.',
        })
        formRef.current?.reset()
        setShowPassword(false)
      }
    })
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-6">
      {message && (
        <div
          className={`p-4 rounded-xl text-sm ${
            message.type === 'success'
              ? 'bg-green-50 border border-green-200 text-green-700'
              : 'bg-red-50 border border-red-200 text-red-700'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-ink">Status</p>
          <p className="text-xs text-ink/50 mt-0.5">
            When on, after your password a 6-digit code is sent to your admin email.
          </p>
        </div>
        <span
          className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
            enabled
              ? 'bg-green-50 border border-green-200 text-green-700'
              : 'bg-cream-deep border border-cream-line text-ink/60'
          }`}
        >
          {enabled ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
          {enabled ? 'Enabled' : 'Disabled'}
        </span>
      </div>

      <div>
        <label htmlFor="admin-2faPassword" className="block text-sm font-semibold text-ink/80 mb-1.5">
          Current Password
        </label>
        <div className="relative">
          <input
            id="admin-2faPassword"
            type={showPassword ? 'text' : 'password'}
            name="currentPassword"
            autoComplete="current-password"
            required
            className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-cream-line bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-teal-700/40 focus:border-teal-700 transition-all"
          />
          <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/40 hover:text-ink/75 transition-colors"
            aria-label={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? <EyeOff className="w-4.5 h-4.5" /> : <Eye className="w-4.5 h-4.5" />}
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={pending}
        className="admin-primary-action w-full py-2.5 px-4 rounded-xl"
      >
        {pending ? (
          <div className="w-5 h-5 border-2 border-black/30 border-t-black rounded-full animate-spin" />
        ) : target ? (
          <>
            <ShieldCheck className="w-4.5 h-4.5" />
            Enable Two-Factor Authentication
          </>
        ) : (
          <>
            <ShieldOff className="w-4.5 h-4.5" />
            Disable Two-Factor Authentication
          </>
        )}
      </button>
    </form>
  )
}
