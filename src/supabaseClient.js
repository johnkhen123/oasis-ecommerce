import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Supabase is not configured: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set in .env.local.'
  )
}

// A service-role key bypasses every RLS policy, so it must never reach the
// browser bundle. Refuse to start if one was pasted into the public env vars.
function assertBrowserSafeKey(key) {
  const parts = key.split('.')
  if (parts.length !== 3) return // Newer publishable keys are opaque.

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')))
    if (typeof payload.role === 'string' && payload.role !== 'anon') {
      throw new Error(
        `Refusing to start: the configured Supabase key has role "${payload.role}". Only the anon/publishable key may be used in the browser.`
      )
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Refusing to start')) throw error
    // Not a decodable JWT: nothing to inspect.
  }
}

assertBrowserSafeKey(supabaseAnonKey)

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true, // restore the session after a page refresh
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
})
