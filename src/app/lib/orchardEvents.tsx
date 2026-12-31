"use client";

import { useEffect } from "react";
import { inject, track as send, type BeforeSend } from "@vercel/analytics";

const milestones = [
  "voice_setup_requested", "voice_connected", "voice_permission_denied",
  "voice_setup_timeout", "voice_setup_failed", "voice_unsupported",
  "first_voice_turn_committed", "first_voice_exchange", "game_completed_after_exchange",
  "game_completed_after_turn", "game_completed_without_input", "game_started",
  "round_started", "round_completed", "game_completed",
  "game_replayed", "recap_ready", "recap_failed",
  "share_attempted", "share_cancelled", "results_shared",
  "results_copied", "share_manual", "share_composer_requested",
] as const;
type Milestone = (typeof milestones)[number];

const home = "https://www.gameorchard.beer/";
export const resultLink = home + "?utm_source=results&utm_medium=share";

// Settings can change after hydration. Only exact public pages are eligible,
// and a storage failure must never block either game or a puzzle link.
export function publicPlay(): boolean {
  try {
    if (typeof window === "undefined" || window.top !== window.self ||
        process.env.NODE_ENV !== "production" ||
        (process.env.NEXT_PUBLIC_VERCEL_ENV && process.env.NEXT_PUBLIC_VERCEL_ENV !== "production") ||
        ![home, resultLink].includes(window.location.href)) return false;
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
    if (nav.onLine === false || nav.globalPrivacyControl || nav.webdriver || /headless/i.test(nav.userAgent) ||
        [nav.doNotTrack, nav.msDoNotTrack, (window as Window & { doNotTrack?: string }).doNotTrack]
          .some(value => /^(1|true|yes|on)$/i.test(String(value)))) return false;
    const ref = document.referrer;
    if (ref && ![home, resultLink, "https://houseboatstudios.com/"].includes(ref)) return false;
    // The collector reads attribution independently of the beforeSend callback.
    const storage = window.localStorage;
    return !("__va_attribution" in storage) && storage.getItem("__va_attribution") === null;
  } catch {
    return false;
  }
}

let installed = false;
let recordingPlay = false;
export const safePage: BeforeSend = event => {
  try {
    if (!installed || !publicPlay() || event.url !== window.location.href) return null;
    const { type, url } = event;
    if (type === "pageview") return { type, url };
    const name = (event as { payload?: { name?: Milestone } }).payload?.name;
    if (!recordingPlay || type !== "event" || !name || !milestones.includes(name)) return null;
    return { type, url, payload: { name } };
  } catch {
    return null;
  }
};

export function track(event: Milestone) {
  try {
    if (recordingPlay && installed && publicPlay() && milestones.includes(event)) send(event);
  } catch { /* A counter cannot interrupt a game or handoff. */ }
}

// The single page and custom events use the same URL filter. On localhost,
// load only the same-origin demo adapter with all telemetry disabled.
export function OrchardAnalytics({ gamesAvailable = false }: { gamesAvailable?: boolean }) {
  useEffect(() => {
    recordingPlay = gamesAvailable;
    try {
      if (publicPlay()) {
        if (installed || window.va || window.vai || window.vaq) return;
        installed = true;
        try {
          inject({ mode: "production", beforeSend: safePage, framework: "next", debug: false });
        } catch {
          installed = false;
        }
      }
      else if (window.location.hostname === "127.0.0.1" &&
               new URLSearchParams(window.location.search).get("demo") === "1") {
        inject({ scriptSrc: "/_vercel/insights/script.js", disableAutoTrack: true,
          beforeSend: () => null, debug: false });
      }
    } catch { /* Continue playing when the collector is unavailable. */ }
  }, [gamesAvailable]);
  return null;
}
