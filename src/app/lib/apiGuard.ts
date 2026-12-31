import { NextRequest } from "next/server";

// Origins allowed to call the API routes that spend OpenAI money.
const ALLOWED_ORIGINS = new Set([
  "https://gameorchard.beer",
  "https://www.gameorchard.beer",
]);

export function isAllowedRequest(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  // Browsers omit Origin for same-origin GETs. Do not mint a session for
  // a foreign site's embedded GET or a cross-origin form POST.
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  if (ALLOWED_ORIGINS.has(origin)) return true;
  // Next can normalize 127.0.0.1 to localhost and omit the custom server port.
  const host = req.headers.get("host");
  if (!host) return origin === req.nextUrl.origin;
  const protocol = process.env.VERCEL ? "https:" : req.nextUrl.protocol;
  return origin === protocol + "//" + host;
}

export function corsHeadersFor(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin");
  return {
    ...(origin && isAllowedRequest(req) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "private, no-store",
    Vary: "Origin",
  };
}

/**
 * Best-effort per-IP rate limiter (in-memory, per lambda instance).
 * Not bulletproof, but stops casual abuse of the OpenAI-backed routes.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(
  req: NextRequest,
  key: string,
  max: number,
  windowMs: number,
  mode: "take" | "peek" = "take",
): { ok: boolean; retryAfterSec: number } {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const bucketKey = `${key}:${ip}`;
  const now = Date.now();
  const bucket = buckets.get(bucketKey);

  if (!bucket || now >= bucket.resetAt) {
    if (mode === "take") buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }

  if (bucket.count >= max) {
    return {
      ok: false,
      retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
    };
  }
  if (mode === "take") bucket.count++;
  return { ok: true, retryAfterSec: 0 };
}

// Keep the map from growing without bound on long-lived instances.
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (now > bucket.resetAt) buckets.delete(key);
  }
}, 60_000).unref?.();
