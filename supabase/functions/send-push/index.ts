// Sends one saved notification to the user's phones.
// Called by a Supabase Database Webhook on INSERT into public.notifications.
// Secrets needed: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@example.com)
import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT')!,
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!
)

// Only real browser push services, so a saved address can't point this server somewhere else
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']
function isPushService(endpoint: string) {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))
  } catch {
    return false
  }
}

Deno.serve(async (req) => {
  const id = (await req.json().catch(() => null))?.record?.id
  if (typeof id !== 'string') return new Response('Missing notification id', { status: 400 })

  // Text and receiver come from the database, not the request, and each notification is sent only once
  const { data: note, error } = await db
    .from('notifications')
    .update({ pushed_at: new Date().toISOString() })
    .eq('id', id)
    .is('pushed_at', null)
    .select('id, user_id, title, message, link')
    .maybeSingle()
  if (error) {
    console.error('load notification', error.message)
    return new Response('Database error', { status: 500 })
  }
  if (!note) return Response.json({ sent: 0 })

  const { data: subs, error: subError } = await db
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', note.user_id)
  if (subError) {
    console.error('load subscriptions', subError.message)
    return new Response('Database error', { status: 500 })
  }

  const payload = JSON.stringify({ id: note.id, title: note.title, body: note.message, link: note.link })
  const results = await Promise.all(
    (subs || []).map(async (s) => {
      if (!isPushService(s.endpoint)) return false
      try {
        const r = webpush.generateRequestDetails(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: 60 * 60 * 24, urgency: 'high' }
        )
        const res = await fetch(r.endpoint, { method: 'POST', headers: r.headers, body: r.body })
        if (res.status === 404 || res.status === 410) {
          // Phone turned notifications off or removed the app
          await db.from('push_subscriptions').delete().eq('id', s.id)
        } else if (!res.ok) {
          console.error('push failed', res.status, await res.text())
        }
        return res.ok
      } catch (err) {
        console.error('push error', err)
        return false
      }
    })
  )
  return Response.json({ sent: results.filter(Boolean).length })
})
