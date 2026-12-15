'use client'

import { useRef, useState, useTransition } from 'react'
import { changeAdminEmail } from '@/actions/admin/profile'
import { Eye, EyeOff, Lock, Mail, MailCheck } from 'lucide-react'

export default function ChangeEmailForm({ currentEmail }: { currentEmail: string }) {
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setMessage(null)

    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const res = await changeAdminEmail(formData)
      if (res.error) {
        setMessage({ type: 'error', text: res.error })
      } else {
        setMessage({
          type: 'success',
          text: 'Email updated successfully! Use the new email the next time you log in.',
        })
        formRef.current?.reset()
        setShowPassword(false)
      }
    })
  }

  const inputClass =
    'w-full pl-10 pr-4 py-2.5 rounded-xl border border-cream-line bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-teal-700/40 focus:border-teal-700 transition-all'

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

      <p className="text-sm text-ink/60">
        Current email: <span className="font-semibold text-ink">{currentEmail || '—'}</span>
      </p>

      <div>
        <label htmlFor="admin-newEmail" className="block text-sm font-semibold text-ink/80 mb-1.5">
          New Email Address
        </label>
        <div className="relative">
          <input
            id="admin-newEmail"
            type="email"
            name="newEmail"
            autoComplete="email"
            required
            className={inputClass}
          />
          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
        </div>
      </div>

      <div>
        <label htmlFor="admin-emailPassword" className="block text-sm font-semibold text-ink/80 mb-1.5">
          Current Password
        </label>
        <div className="relative">
          <input
            id="admin-emailPassword"
            type={showPassword ? 'text' : 'password'}
            name="currentPassword"
            autoComplete="current-password"
            required
            className={`${inputClass} pr-11`}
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
        ) : (
          <>
            <MailCheck className="w-4.5 h-4.5" />
            Update Email
          </>
        )}
      </button>
    </form>
  )
}
