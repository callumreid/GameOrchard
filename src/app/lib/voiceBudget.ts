// Server-side opt-in. A shared key alone cannot enable a paid route.
// Keep this switch off until project limits and account ownership are verified.
export function voiceProjectEnabled() {
  if (process.env.HOUSEBOAT_VOICE_PROJECT !== "gameorchard" || process.env.VOICE_DISABLED === "1") return false;
  const builtFor = process.env.NEXT_PUBLIC_VERCEL_ENV;
  if (builtFor && builtFor !== "production") return false;
  const env = process.env.VERCEL_ENV;
  const target = process.env.VERCEL_TARGET_ENV;
  if ((env && env !== "production") || (target && target !== "production") ||
      (process.env.VERCEL && env !== "production")) return false;
  return true;
}

// Only the boolean reaches rendered page components. Request handlers check
// again at request time and can still refuse a paused or prefetched session.
export function voiceAvailable() {
  return voiceProjectEnabled() && Boolean(process.env.OPENAI_API_KEY);
}

export function voiceApproved(headers: Headers) {
  return voiceProjectEnabled() && !["purpose", "sec-purpose", "next-router-prefetch"].some(key =>
    /prefetch|prerender|^1$/i.test(headers.get(key) || "")
  );
}
