import { useEffect, useState } from 'react'
import { BellRing, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { disablePush, enablePush, getPushState, isPushReady, type PushState } from '@/lib/push'

const DISMISSED_KEY = 'hisaab-push-dismissed'

/** `banner`: small reminder shown across the app until enabled or closed. Otherwise the full on/off card. */
export function PushPrompt({ banner = false }: { banner?: boolean }) {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) === '1')

  useEffect(() => {
    isPushReady()
      .then(async (ready) => {
        if (ready) setState(await getPushState())
      })
      .catch((err) => console.error('push', err))
  }, [])

  if (!state) return null
  if (banner && (dismissed || (state !== 'off' && state !== 'ios-install'))) return null

  const turnOn = async () => {
    setBusy(true)
    try {
      const next = await enablePush()
      setState(next)
      if (next === 'on') toast.success('Notifications are on for this phone')
    } catch (err) {
      console.error(err)
      // The browser itself has no working push service (in-app browsers, Brave with push switched off)
      const noPushService = err instanceof DOMException && err.name === 'AbortError'
      toast.error(
        noPushService
          ? 'This browser cannot receive notifications. Please open Hisaab in Chrome or Edge.'
          : 'Could not turn on notifications. Please try again later.'
      )
    } finally {
      setBusy(false)
    }
  }

  const turnOff = async () => {
    setBusy(true)
    try {
      await disablePush()
      setState('off')
      toast.success('Notifications are off for this phone')
    } catch (err) {
      console.error(err)
      toast.error('Could not turn off notifications')
    } finally {
      setBusy(false)
    }
  }

  const text: Record<PushState, string> = {
    on: 'This phone gets a notification when you are added to a split or tiffin, or when someone pays you.',
    off: 'Get a notification on this phone when you are added to a split or tiffin, or when someone pays you.',
    blocked: 'Notifications are blocked for Hisaab. Allow them in your browser or phone settings, then reopen this page.',
    'ios-install': 'On iPhone: tap Share, then Add to Home Screen. Open Hisaab from there to turn on notifications.',
    unsupported: 'This browser does not support notifications. On Android, use Chrome.',
  }

  return (
    <div className={`card flex items-center gap-3 p-4 ${banner ? 'mb-5' : ''}`}>
      <BellRing className="h-5 w-5 shrink-0 text-brand-600" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Phone notifications{state === 'on' ? ' are on' : ''}</p>
        <p className="text-xs text-slate-500 mt-0.5">{text[state]}</p>
      </div>
      {state === 'off' && (
        <button type="button" className="btn-primary !py-2 !px-4 !text-xs shrink-0" disabled={busy} onClick={turnOn}>
          Turn on
        </button>
      )}
      {state === 'on' && (
        <button type="button" className="btn-secondary !py-2 !px-4 !text-xs shrink-0" disabled={busy} onClick={turnOff}>
          Turn off
        </button>
      )}
      {banner && (
        <button
          type="button"
          className="btn-ghost !p-2 shrink-0"
          aria-label="Close"
          onClick={() => {
            localStorage.setItem(DISMISSED_KEY, '1')
            setDismissed(true)
          }}
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
