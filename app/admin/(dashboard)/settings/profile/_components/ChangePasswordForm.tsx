'use client'

import { useRef, useState, useTransition } from 'react'
import { changeAdminPassword } from '@/actions/admin/profile'
import { Eye, EyeOff, KeyRound, Lock } from 'lucide-react'

const FIELDS = [
  { name: 'currentPassword', label: 'Current Password', autoComplete: 'current-password' },
  { name: 'newPassword', label: 'New Password', autoComplete: 'new-password' },
  { name: 'confirmPassword', label: 'Confirm New Password', autoComplete: 'new-password' },
] as const

export default function ChangePasswordForm() {
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [visible, setVisible] = useState<Record<string, boolean>>({})
  const formRef = useRef<HTMLFormElement>(null)

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setMessage(null)

    const formData = new FormData(e.currentTarget)
    if (formData.get('newPassword') !== formData.get('confirmPassword')) {
      setMessage({ type: 'error', text: 'New password and confirm password do not match.' })
      return
    }

    startTransition(async () => {
      const res = await changeAdminPassword(formData)
      if (res.error) {
        setMessage({ type: 'error', text: res.error })
      } else {
        setMessage({ type: 'success', text: 'Password changed successfully!' })
        formRef.current?.reset()
        setVisible({})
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

      {FIELDS.map((field) => (
        <div key={field.name}>
          <label
            htmlFor={`admin-${field.name}`}
            className="block text-sm font-semibold text-ink/80 mb-1.5"
          >
            {field.label}
          </label>
          <div className="relative">
            <input
              id={`admin-${field.name}`}
              type={visible[field.name] ? 'text' : 'password'}
              name={field.name}
              autoComplete={field.autoComplete}
              required
              minLength={field.name === 'currentPassword' ? undefined : 8}
              className="w-full pl-10 pr-11 py-2.5 rounded-xl border border-cream-line bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-teal-700/40 focus:border-teal-700 transition-all"
            />
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
            <button
              type="button"
              onClick={() => setVisible((v) => ({ ...v, [field.name]: !v[field.name] }))}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/40 hover:text-ink/75 transition-colors"
              aria-label={visible[field.name] ? 'Hide password' : 'Show password'}
            >
              {visible[field.name] ? <EyeOff className="w-4.5 h-4.5" /> : <Eye className="w-4.5 h-4.5" />}
            </button>
          </div>
        </div>
      ))}

      <p className="text-xs text-ink/50">Password must be at least 8 characters long.</p>

      <button
        type="submit"
        disabled={pending}
        className="admin-primary-action w-full py-2.5 px-4 rounded-xl"
      >
        {pending ? (
          <div className="w-5 h-5 border-2 border-black/30 border-t-black rounded-full animate-spin" />
        ) : (
          <>
            <KeyRound className="w-4.5 h-4.5" />
            Change Password
          </>
        )}
      </button>
    </form>
  )
}
