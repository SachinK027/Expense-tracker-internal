import { supabase } from '@/lib/supabase'

/** Public half of the push key pair (safe to ship). The private half lives only in Supabase secrets. */
const VAPID_PUBLIC_KEY =
  'BIGSRDKU5PnM4nJ6EQpuBAAzwMOL2vuU_GpOigg2IoxNRvsn76GXYpEH7NnUqnIKhMygKE_w5AVllXYD3j8obSA'

/** Remembers that this phone wants notifications, so they come back after logging in again */
const WANTED_KEY = 'hisaab-push'

export type PushState = 'on' | 'off' | 'blocked' | 'ios-install' | 'unsupported'

function isSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1)
}

function keyBytes(base64url: string) {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) || null
}

/** False until migration 005 has been run, so nobody sees a button that can't work yet */
export async function isPushReady() {
  const { error } = await supabase.from('push_subscriptions').select('id').limit(1)
  return !error
}

export async function getPushState(): Promise<PushState> {
  // iPhone allows web notifications only when the site is opened from the Home Screen
  if (!isSupported()) return isIOS() ? 'ios-install' : 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  if (Notification.permission !== 'granted' || localStorage.getItem(WANTED_KEY) !== 'on') return 'off'
  return (await currentSubscription()) ? 'on' : 'off'
}

async function subscribeAndSave() {
  await navigator.serviceWorker.register('/sw.js')
  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }))
  const { endpoint, keys } = sub.toJSON()
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: keys?.p256dh,
    p_auth: keys?.auth,
  })
  if (error) {
    await sub.unsubscribe()
    throw new Error(error.message)
  }
}

/** Call from a tap: browsers ignore permission requests that don't come from one. */
export async function enablePush(): Promise<PushState> {
  if (!isSupported()) return getPushState()
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return getPushState()
  await subscribeAndSave()
  localStorage.setItem(WANTED_KEY, 'on')
  return 'on'
}

/** After login or app start: link this phone to the person now logged in. */
export async function resumePush() {
  if (!isSupported() || Notification.permission !== 'granted' || localStorage.getItem(WANTED_KEY) !== 'on') return
  await subscribeAndSave()
}

/** Stops notifications on this phone. On logout the choice is remembered for the next login. */
export async function disablePush({ remember = false } = {}) {
  if (!isSupported()) return
  if (!remember) localStorage.removeItem(WANTED_KEY)
  const sub = await currentSubscription()
  if (!sub) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe()
}
