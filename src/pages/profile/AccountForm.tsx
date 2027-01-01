import { useRef, useState, type FormEvent } from 'react'
import { Camera, Loader2, Save } from 'lucide-react'
import AccountTypeSelector from '../../components/AccountTypeSelector'
import Field from '../../components/Field'
import UserAvatar from '../../components/UserAvatar'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { workspaceFor } from '../../lib/roles'
import { fileToAvatar } from '../../lib/utils'
import { useSubmitGuard } from '../../lib/mutationGuard'
import type { SignupRole } from '../../types'

export default function AccountForm() {
  const { user, updateProfile } = useAuth()
  const toast = useToast()
  const file = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState({ name: user?.name ?? '', phone: user?.phone ?? '', city: user?.city ?? '' })
  const [role, setRole] = useState<SignupRole>(() => workspaceFor(user))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const saveGuard = useSubmitGuard()
  const [photoBusy, setPhotoBusy] = useState(false)
  const photoBusyRef = useRef(false)
  const saving = saveGuard.busy
  const working = saving || photoBusy
  if (!user) return null

  const changePhoto = async (f?: File) => {
    if (!f || photoBusyRef.current || saving) return
    photoBusyRef.current = true
    setPhotoBusy(true)
    try {
      const avatar = await fileToAvatar(f)
      if (await updateProfile({ avatar })) toast('Profile photo updated')
    } catch {
      toast('Could not use that image', 'error')
    } finally {
      photoBusyRef.current = false
      setPhotoBusy(false)
    }
  }

  const removePhoto = () => {
    if (photoBusyRef.current || saving) return
    photoBusyRef.current = true
    setPhotoBusy(true)
    void (async () => {
      try {
        if (await updateProfile({ avatar: undefined })) toast('Profile photo removed')
      } finally {
        photoBusyRef.current = false
        setPhotoBusy(false)
      }
    })()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (working) return
    const err: Record<string, string> = {}
    if (form.name.trim().length < 2) err.name = 'Enter your full name.'
    if (form.phone.replace(/\D/g, '').length < 10) err.phone = 'Enter a 10-digit phone number.'
    if (!form.city.trim()) err.city = 'Enter your city.'
    setErrors(err)
    if (Object.keys(err).length) return
    void saveGuard.run(async () => {
      const switching = role !== workspaceFor(user)
      const saved = await updateProfile({
        name: form.name.trim(),
        phone: form.phone.trim(),
        city: form.city.trim(),
        accountType: role,
      })
      if (!saved) return
      toast(switching ? `Switched to ${role === 'farmer' ? 'Farmer' : 'Pet Owner'} mode` : 'Account details saved')
    })
  }

  return (
    <form onSubmit={submit} className="card grid gap-5 p-5 sm:p-7" noValidate>
      <div>
        <h2 className="text-lg font-bold">Account details</h2>
        <p className="text-sm text-ink-500">These details are used across your Vetzora account.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 sm:gap-4">
        <UserAvatar user={user} className="h-16 w-16 shrink-0 text-xl sm:h-20 sm:w-20 sm:text-2xl" />
        <div className="flex min-w-0 flex-wrap gap-2">
          <button type="button" className="btn-ghost" onClick={() => file.current?.click()} disabled={working}>
            {photoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />} {photoBusy ? 'Updating…' : 'Change photo'}
          </button>
          {user.avatar && <button type="button" className="btn-ghost" onClick={removePhoto} disabled={working}>Remove</button>}
        </div>
        <input ref={file} type="file" accept="image/*" className="hidden" disabled={working} onChange={(e) => { void changePhoto(e.target.files?.[0]); e.target.value = '' }} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" error={errors.name}><input className="input" value={form.name} disabled={working} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Email" hint="Email cannot be changed."><input className="input bg-ink-50 text-ink-500" value={user.email} readOnly /></Field>
        <Field label="Phone" error={errors.phone}><input type="tel" className="input" value={form.phone} disabled={working} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
        <Field label="City" error={errors.city}><input className="input" value={form.city} disabled={working} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
      </div>

      <div className="grid gap-3 border-t border-ink-100 pt-5">
        <p className="text-xs leading-relaxed text-ink-500">
          Switch between Pet Owner and Farmer mode anytime. Your pet and farm data stay saved and come back when you switch back.
        </p>
        <AccountTypeSelector
          value={role}
          onChange={setRole}
          label="Account type"
          labelId="account-type-label"
          disabled={working}
        />
      </div>

      <div className="flex justify-end">
        <button disabled={working} className="btn-primary w-full sm:w-auto">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}
