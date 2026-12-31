"use client";

import { Suspense } from "react";
import { TranscriptProvider } from "@/app/contexts/TranscriptContext";
import { EventProvider } from "@/app/contexts/EventContext";
import { GameSessionProvider } from "@/app/providers/GameSessionProvider";
import Games from "./Games";

export default function VoiceHome() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <TranscriptProvider>
        <EventProvider>
          <GameSessionProvider>
            <Games />
          </GameSessionProvider>
        </EventProvider>
      </TranscriptProvider>
    </Suspense>
  );
}
