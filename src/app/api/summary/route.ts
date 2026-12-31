import { voiceApproved } from "../../lib/voiceBudget";
import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { corsHeadersFor, isAllowedRequest, rateLimit } from "../../lib/apiGuard";

export const dynamic = "force-dynamic";

export async function OPTIONS(req: NextRequest) {
  return new Response(null, {
    status: isAllowedRequest(req) ? 204 : 403,
    headers: corsHeadersFor(req),
  });
}

export async function POST(req: NextRequest) {
  const corsHeaders = corsHeadersFor(req);
  if (!isAllowedRequest(req)) {
    return NextResponse.json({ error: "Origin unavailable" }, { status: 403, headers: corsHeaders });
  }
  if (!voiceApproved(req.headers) || !process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "Service unavailable" }, { status: 503, headers: corsHeaders });
  }

  const limit = rateLimit(req, "summary", 20, 15 * 60 * 1000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "rate limited" },
      {
        status: 429,
        headers: { ...corsHeaders, "Retry-After": String(limit.retryAfterSec) },
      }
    );
  }

  if (Number(req.headers.get("content-length")) > 64_000) {
    return NextResponse.json({ error: "Request too large" }, { status: 413, headers: corsHeaders });
  }
  const body = await req.json().catch(() => null);
  const { results, totalScore, rounds } = body || {};
  if (!Array.isArray(results) || results.length < 1 || results.length > 3 ||
      rounds !== results.length || !Number.isFinite(totalScore) ||
      !results.every(r => typeof r?.name === "string" && Number.isFinite(r.score) &&
        typeof r.success === "boolean")) {
    return NextResponse.json({ error: "Invalid results" }, { status: 400, headers: corsHeaders });
  }
  try {
    const openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 12_000,
      maxRetries: 0,
    });
    const roundSummaries = results.map((r, i) => {
      const message = typeof r.message === "string" ? r.message.slice(0, 400) : "";
      const conversation = typeof r.conversation === "string" ? r.conversation.slice(-1600) : "";
      const header = `Round ${i + 1} — ${r.name.slice(0, 80)}: score ${r.score}${
        r.success ? " (success)" : " (fail)"
      }${message ? " — " + message : ""}`;
      return header + (conversation ? "\nConversation:\n" + conversation : "");
    }).join("\n\n");

    const prompt = `You are a witty commentator. Produce an X-friendly recap using emoji bullet lines.
Output format:
- One line per round: "<emoji> R{n}: <very short recap highlighting the player's best move>"
- Final line: "<emoji> Overall: <very short wrap-up>; Score: ${totalScore ?? 0}"

Constraints:
- Entire post must fit within 240 characters total (aim 200–240). No links, hashtags, or headers.
- Keep each line ultra concise. Use 1–3 word player quotes only if essential.
- Tone is playful and positive; no insults.

Rounds: ${rounds ?? 3}
Round details with transcripts (use sparingly):
${roundSummaries}`;

    const response = await openai.responses.create({
      model: "gpt-6-luna",
      input: prompt,
      reasoning: { effort: "none" },
      store: false,
      max_output_tokens: 150,
    }, { signal: req.signal });

    const summary = response.output_text?.trim().slice(0, 240);
    if (response.usage) {
      try {
        const count = (n: unknown) =>
          typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
        console.info("orchard_summary_usage", {
          model: "gpt-6-luna",
          input: count(response.usage.input_tokens),
          output: count(response.usage.output_tokens),
          cached: count(response.usage.input_tokens_details?.cached_tokens),
          written: count(response.usage.input_tokens_details?.cache_write_tokens),
        });
      } catch { /* Keep the prepared recap if reporting fails. */ }
    }
    return NextResponse.json(
      { summary: summary || "You played with style. The crowd goes wild." },
      { headers: corsHeaders }
    );
  } catch {
    console.error("Game summary unavailable");
    return NextResponse.json(
      { error: "Failed to generate summary" },
      { status: 500, headers: corsHeaders }
    );
  }
}
