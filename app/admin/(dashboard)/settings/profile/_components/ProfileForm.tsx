'use client'

import { useTransition, useState } from 'react'
import { updateAdminProfile } from '@/actions/admin/profile'
import { User, Mail, Phone, ShieldCheck } from 'lucide-react'

export default function ProfileForm({ initialProfile }: { initialProfile: any }) {
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setMessage(null)

    const formData = new FormData(e.currentTarget)
    startTransition(async () => {
      const res = await updateAdminProfile(formData)
      if (res.error) {
        setMessage({ type: 'error', text: res.error })
      } else {
        setMessage({ type: 'success', text: 'Profile updated successfully!' })
      }
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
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

      <div>
        <label className="block text-sm font-semibold text-ink/80 mb-1.5">
          Full Name
        </label>
        <div className="relative">
          <input
            type="text"
            name="fullName"
            defaultValue={initialProfile.full_name || ''}
            required
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-cream-line bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-teal-700/40 focus:border-teal-700 transition-all"
          />
          <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
        </div>
      </div>

      <div>
        <label className="block text-sm font-semibold text-ink/80 mb-1.5">
          Email Address
        </label>
        <div className="relative">
          <input
            type="email"
            value={initialProfile.email || ''}
            readOnly
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-cream-line bg-cream-deep text-ink/60 cursor-not-allowed focus:outline-none"
          />
          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
        </div>
        <p className="mt-1.5 text-xs text-ink/50">
          To change your login email, use the Change Email section below.
        </p>
      </div>

      <div>
        <label className="block text-sm font-semibold text-ink/80 mb-1.5">
          Phone Number
        </label>
        <div className="relative">
          <input
            type="text"
            name="phone"
            defaultValue={initialProfile.phone || ''}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-cream-line bg-panel text-ink focus:outline-none focus:ring-2 focus:ring-teal-700/40 focus:border-teal-700 transition-all"
          />
          <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-ink/40" />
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
            <ShieldCheck className="w-4.5 h-4.5" />
            Save Profile Changes
          </>
        )}
      </button>
    </form>
  )
}
