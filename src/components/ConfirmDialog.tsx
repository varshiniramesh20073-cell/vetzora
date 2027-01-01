import { Loader2 } from 'lucide-react'
import Modal from './Modal'

interface Props {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  busyLabel?: string
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** Small confirmation modal used before destructive actions such as deleting a post. */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Delete',
  busyLabel = 'Deleting…',
  busy = false,
  onCancel,
  onConfirm,
}: Props) {
  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <p className="text-sm leading-relaxed text-ink-700">{message}</p>
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> {busyLabel}</> : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
