"use client";

import { useEffect, useRef } from "react";
import { publicPlay } from "../lib/orchardEvents";

const flight = "https://houseboatstudios.com/fruit-flight";
const unmeasured = flight + "?qa=1";

export default function FruitLink({ primary = false }: { primary?: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);

  // Server markup and no-JS visits take the unmeasured route. Check again
  // synchronously before native navigation, even after an opt-out in another tab.
  function refresh() {
    if (link.current) link.current.href = publicPlay() ? flight : unmeasured;
  }

  useEffect(() => {
    refresh();
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return (
    <a
      ref={link}
      href={unmeasured}
      rel="noreferrer noopener"
      referrerPolicy="no-referrer"
      onFocus={refresh}
      onPointerDown={refresh}
      onContextMenu={refresh}
      onClick={refresh}
      onAuxClick={refresh}
      className={primary
        ? "inline-flex min-h-14 items-center gap-3 rounded-full bg-emerald-300 px-7 py-3 text-lg font-extrabold text-emerald-950 shadow-lg hover:bg-emerald-200 focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4"
        : "mt-2 inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-bold text-white underline underline-offset-4 hover:bg-black/20 focus-visible:outline focus-visible:outline-2"}
    >
      {primary ? <>Play Fruit Flight <span aria-hidden="true">→</span></> : "Play Fruit Flight free without a microphone"}
    </a>
  );
}
