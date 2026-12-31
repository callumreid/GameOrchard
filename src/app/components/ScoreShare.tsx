"use client";
import React, { useRef, useState } from "react";
import { resultLink, track } from "../lib/orchardEvents";

export default function ScoreShare({ score }: { score: number }) {
  const busy = useRef(false);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const text = `I scored ${score} in Game Orchard! Can you beat me?`;
  const message = text + " " + resultLink;
  const intent = "https://twitter.com/intent/tweet?" +
    new URLSearchParams({ text, url: resultLink }).toString();

  const share = async () => {
    if (busy.current) return;
    busy.current = true;
    setStatus("");
    setManual(false);
    track("share_attempted");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "Game Orchard", text, url: resultLink });
        track("results_shared");
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
        track("results_copied");
        setStatus("Score and link copied.");
        return;
      }
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === "AbortError") {
        track("share_cancelled");
        return;
      }
      if (name === "InvalidStateError") {
        setStatus("Finish sharing, then try again.");
        return;
      }
    } finally {
      busy.current = false;
    }
    // A failed handoff never opens another app or writes to the clipboard.
    track("share_manual");
    setManual(true);
  };

  return (
    <>
      <button type="button" onClick={share} aria-describedby="score-privacy"
        className="bg-black text-white px-6 py-3 rounded-full text-lg hover:bg-gray-800">
        Share
      </button>
      <div className="basis-full text-sm">
        <p id="score-privacy">Only your score and a game link are shared.</p>
        <a className="inline-flex items-center min-h-11 underline" href={intent}
          target="_blank" rel="noopener noreferrer" onClick={() => track("share_composer_requested")}>
          Post score on X
        </a>
        <p role="status">{manual ? "Select and copy your score and link." : status}</p>
        {manual && <textarea className="p-2 w-full text-base text-black bg-white rounded-lg"
          aria-label="Score and game link" readOnly value={message} rows={4}
          onFocus={event => event.currentTarget.select()} />}
      </div>
    </>
  );
}
