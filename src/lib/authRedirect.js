// Password-recovery URL helpers. Supabase appends the recovery token to the
// hash; the redirect back to the app must be an origin + path only, so a token
// from an earlier attempt is never carried into the next request.

export function recoveryRedirectTo(location) {
  const origin = location?.origin || '';
  const pathname = location?.pathname || '/';
  return `${origin}${pathname}`;
}

/** True for a Supabase recovery link such as #access_token=…&type=recovery. */
export function isRecoveryUrl(hash = '') {
  return /(?:^|[#&?])type=recovery(?:&|$)/.test(String(hash));
}
