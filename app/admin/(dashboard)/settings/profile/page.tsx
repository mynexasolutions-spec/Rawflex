import { getAdminProfile, getAdmin2FAStatus } from '@/actions/admin/profile'
import ProfileForm from './_components/ProfileForm'
import ChangePasswordForm from './_components/ChangePasswordForm'
import ChangeEmailForm from './_components/ChangeEmailForm'
import TwoFactorForm from './_components/TwoFactorForm'

export const metadata = {
  title: 'Manage Profile | Admin Dashboard',
}

export default async function ManageProfilePage() {
  const [profile, twoFactorEnabled] = await Promise.all([
    getAdminProfile(),
    getAdmin2FAStatus(),
  ])

  return (
    <div className="max-w-xl mx-auto space-y-8 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold text-ink">Manage Profile</h1>
        <p className="mt-1 text-sm text-ink/60">
          Update your administration details and contact information.
        </p>
      </div>

      <div className="bg-panel p-6 rounded-2xl border border-cream-line shadow-sm">
        <ProfileForm initialProfile={profile} />
      </div>

      <div>
        <h2 className="text-lg font-bold text-ink">Change Email</h2>
        <p className="mt-1 text-sm text-ink/60">
          Update the email you use to sign in to the admin dashboard.
        </p>
      </div>

      <div className="bg-panel p-6 rounded-2xl border border-cream-line shadow-sm">
        <ChangeEmailForm currentEmail={profile?.email || ''} />
      </div>

      <div>
        <h2 className="text-lg font-bold text-ink">Two-Factor Authentication</h2>
        <p className="mt-1 text-sm text-ink/60">
          Add an extra step at login: a one-time code emailed to your admin address.
        </p>
      </div>

      <div className="bg-panel p-6 rounded-2xl border border-cream-line shadow-sm">
        <TwoFactorForm initialEnabled={twoFactorEnabled} />
      </div>

      <div>
        <h2 className="text-lg font-bold text-ink">Change Password</h2>
        <p className="mt-1 text-sm text-ink/60">
          Update the password you use to sign in to the admin dashboard.
        </p>
      </div>

      <div className="bg-panel p-6 rounded-2xl border border-cream-line shadow-sm">
        <ChangePasswordForm />
      </div>
    </div>
  )
}
