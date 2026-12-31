import { voiceApproved } from "../../lib/voiceBudget";
import { clientSecretPayload, ephemeralKey, SECRET_ENDPOINT } from "../../lib/realtimeConfig";
import { NextRequest, NextResponse } from "next/server";
import { corsHeadersFor, isAllowedRequest, rateLimit } from "../../lib/apiGuard";

export const dynamic = "force-dynamic";

export async function OPTIONS(req: NextRequest) {
  return new Response(null, {
    status: isAllowedRequest(req) ? 204 : 403,
    headers: corsHeadersFor(req),
  });
}

const sessionLimit = (req: NextRequest, mode: "take" | "peek") =>
  rateLimit(req, "session", 30, 15 * 60 * 1000, mode);
const ready = (req: NextRequest) => voiceApproved(req.headers) && Boolean(process.env.OPENAI_API_KEY);

// Next otherwise maps HEAD to GET. A status check must never mint a session
// or consume a play. This checks local readiness only, not provider health.
export function HEAD(req: NextRequest) {
  const headers = corsHeadersFor(req);
  if (!isAllowedRequest(req)) return new Response(null, { status: 403, headers });
  if (!ready(req)) return new Response(null, { status: 503, headers });
  const limit = sessionLimit(req, "peek");
  if (!limit.ok) headers["Retry-After"] = String(limit.retryAfterSec);
  return new Response(null, { status: limit.ok ? 204 : 429, headers });
}

export async function GET(req: NextRequest) {
  const corsHeaders = corsHeadersFor(req);
  if (!isAllowedRequest(req)) {
    return NextResponse.json({ error: "Origin unavailable" }, { status: 403, headers: corsHeaders });
  }
  if (!ready(req)) {
    return NextResponse.json({ error: "Voice unavailable" }, { status: 503, headers: corsHeaders });
  }

  // Limit ephemeral key requests before making an upstream call.
  const limit = sessionLimit(req, "take");
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many sessions, take a breather in the orchard." },
      {
        status: 429,
        headers: {
          ...corsHeaders,
          "Retry-After": String(limit.retryAfterSec),
        },
      }
    );
  }

  try {
    const response = await fetch(SECRET_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(clientSecretPayload()),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]),
      cache: "no-store",
    });
    if (!response.ok) {
      return NextResponse.json({ error: "Voice unavailable" }, {
        status: response.status === 429 ? 429 : 502,
        headers: corsHeaders,
      });
    }
    const key = ephemeralKey((await response.json())?.value);
    if (!key) {
      return NextResponse.json({ error: "Voice unavailable" }, { status: 502, headers: corsHeaders });
    }
    // Only expose the short-lived credential. Preserve the existing client contract.
    return NextResponse.json({ client_secret: { value: key } }, { headers: corsHeaders });
  } catch {
    console.error("Realtime credential request failed");
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500, headers: corsHeaders }
    );
  }
}
