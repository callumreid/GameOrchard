"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  ReactNode,
} from "react";
import { track } from "../lib/orchardEvents";
import { prepareVoice, VoiceServiceError } from "../lib/prepareVoice";
import { useRealtimeSession } from "../hooks/useRealtimeSession";
import { useTranscript } from "../contexts/TranscriptContext";
import { SessionStatus } from "../types";
import { defaultGameAgentSet } from "../agentConfigs/gameHost";
// import { createModerationGuardrail } from "../agentConfigs/guardrails";

interface GameSessionContextValue {
  sessionStatus: SessionStatus;
  prepareSession: () => Promise<boolean>;
  completeGameSession: () => void;
  setupMessage: string;
  isWebRTCReady: boolean;
  sendUserText: (text: string, options?: { triggerResponse?: boolean }) => void;
  mute: (muted: boolean) => void;
  interrupt: () => void;
  pushToTalkStart: () => Promise<boolean>;
  pushToTalkStop: (commit?: boolean) => Promise<void>;
  isPTTUserSpeaking: boolean;
  resumeOutputAudio: () => void;
}

const GameSessionContext = createContext<GameSessionContextValue | undefined>(
  undefined
);

interface GameSessionProviderProps {
  children: ReactNode;
}

export function GameSessionProvider({ children }: GameSessionProviderProps) {
  const [sessionStatus, setSessionStatus] =
    useState<SessionStatus>("DISCONNECTED");
  const { addTranscriptBreadcrumb, clearTranscript } = useTranscript();
  const attempt = useRef<AbortController | null>(null);
  const [setupMessage, setSetupMessage] = useState("");
  const [isWebRTCReady, setIsWebRTCReady] = useState(false);
  const [isPTTUserSpeaking, setIsPTTUserSpeaking] = useState(false);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  // Keep a play's first milestones across a reconnect. No transcript,
  // user identity or tracking state survives the game.
  const play = useRef({ committed: false, exchanged: false });

  const {
    connect,
    disconnect,
    sendUserText,
    sendEvent,
    mute,
    interrupt,
    pushToTalkStart,
    pushToTalkStop,
    pauseMicHardware,
    resumeOutputAudio,
  } = useRealtimeSession({
    onFirstExchange: () => {
      if (play.current.exchanged) return;
      play.current.exchanged = true;
      track("first_voice_exchange");
    },
    onFirstCommit: () => {
      if (play.current.committed) return;
      play.current.committed = true;
      track("first_voice_turn_committed");
    },
    onConnectionChange: (status) => {
      setSessionStatus(status);
      // The hook verifies the host configuration before reporting connected.
      setIsWebRTCReady(status === "CONNECTED");
      if (status === "DISCONNECTED") {
        clearTranscript();
        attempt.current?.abort();
        attempt.current = null;
        setIsPTTUserSpeaking(false);
        audioElementRef.current?.remove();
        audioElementRef.current = null;
      }
    },
  });

  // Wrap PTT controls to expose speaking state in context
  const wrappedPushToTalkStart = async () => {
    if (sessionStatus !== "CONNECTED" || !isWebRTCReady) return false;
    setIsPTTUserSpeaking(true);
    const talking = await pushToTalkStart();
    if (!talking) setIsPTTUserSpeaking(false);
    return talking;
  };

  const wrappedPushToTalkStop = async (commit = true) => {
    if (sessionStatus !== "CONNECTED") return;
    setIsPTTUserSpeaking(false);
    await pushToTalkStop(commit);
  };

  // Session setup is user initiated. The second tap (Start) preserves the
  // browser gesture needed for playback on mobile Safari.
  const release = () => {
    attempt.current?.abort();
    attempt.current = null;
    disconnect();
    audioElementRef.current?.remove();
    audioElementRef.current = null;
  };

  useEffect(() => {
    return () => {
      attempt.current?.abort();
      audioElementRef.current?.remove();
    };
  }, []);

  const prepareSession = async () => {
    if (attempt.current || sessionStatus !== "DISCONNECTED") return false;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      setSetupMessage("Open this game in Safari or Chrome with microphone access.");
      track("voice_unsupported");
      return false;
    }
    const controller = new AbortController();
    attempt.current = controller;
    setSessionStatus("CONNECTING");
    setSetupMessage("Allow microphone access to play.");
    track("voice_setup_requested");
    const timeout = setTimeout(() => {
      if (attempt.current !== controller) return;
      release();
      setSetupMessage("Setup timed out. Check your microphone permission and try again.");
      track("voice_setup_timeout");
    }, 45000);
    try {
      const { stream, key } = await prepareVoice(
        controller.signal, navigator.mediaDevices, fetch, "/api/session/"
      );
      controller.signal.throwIfAborted();
      setSetupMessage("Connecting to the game host…");
      const audioElement = document.createElement("audio");
      audioElement.autoplay = true;
      audioElement.style.display = "none";
      document.body.appendChild(audioElement);
      audioElementRef.current = audioElement;
      await connect({
        getEphemeralKey: async () => key,
        initialAgents: defaultGameAgentSet,
        audioElement,
        mediaStream: stream,
        signal: controller.signal,
        extraContext: {
          addTranscriptBreadcrumb,
          updateSessionInstructions: (instructions: string) => {
            try {
              sendEvent({
                type: "session.update",
                session: { type: "realtime", instructions },
              });
            } catch (_) {}
          },
        },
      });
      if (controller.signal.aborted) return false;
      setSetupMessage("");
      track("voice_connected");
      return true;
    } catch (error) {
      if (controller.signal.aborted) return false;
      release();
      // A media error can belong to a different window or embedded browser.
      const name = (error as { name?: string } | null)?.name;
      const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
      setSetupMessage(denied
        ? "Allow microphone access in your browser settings, then try again. In an app? Open the link in Safari or Chrome."
        : name === "NotFoundError" ? "No microphone found. Connect a microphone and try again."
        : name === "NotReadableError" ? "Your microphone is busy. Close other apps using it and try again."
        : error instanceof VoiceServiceError
          ? error.message
          : "Couldn’t connect. Check your microphone and connection, then try again.");
      if (denied) track("voice_permission_denied");
      else track("voice_setup_failed");
      return false;
    } finally {
      clearTimeout(timeout);
    }
  };

  // Handle backgrounding/foregrounding: stop mic and mute audio when hidden
  useEffect(() => {
    const handleHidden = () => {
      setIsPTTUserSpeaking(false);
      try {
        // Mute upstream and release microphone hardware to avoid iOS orange dot
        mute(true);
        pauseMicHardware();
      } catch {
        console.warn("Microphone pause interrupted");
      }
      const el = audioElementRef.current;
      if (el) {
        try {
          el.muted = true;
          el.pause();
        } catch (_) {}
      }
    };

    const handleVisible = () => {
      // Do not auto-resume mic; PTT will restore it on user gesture
      const el = audioElementRef.current;
      if (el) {
        try {
          el.muted = false;
          el.volume = 1.0;
          el.play().catch(() => {});
        } catch (_) {}
      }
      try {
        // Best-effort: ensure SDK element resumes on iOS
        resumeOutputAudio();
      } catch (_) {}
      // Only the push-to-talk gesture should unmute microphone input.
    };

    const onVisibilityChange = () => {
      if (document.hidden) { handleHidden(); release(); }
      else handleVisible();
    };

    window.addEventListener("pagehide", release);
    window.addEventListener("pageshow", handleVisible);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", release);
      window.removeEventListener("pageshow", handleVisible);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [mute, pauseMicHardware, resumeOutputAudio]);

  const contextValue: GameSessionContextValue = {
    sessionStatus,
    prepareSession,
    completeGameSession: () => {
      // Only the three-round results screen ends a game here. A disconnect
      // or a permission retry must never be reported as a completion.
      track(play.current.exchanged ? "game_completed_after_exchange" :
        play.current.committed ? "game_completed_after_turn" : "game_completed_without_input");
      play.current = { committed: false, exchanged: false };
      release();
    },
    setupMessage,
    isWebRTCReady,
    sendUserText,
    mute,
    interrupt,
    pushToTalkStart: wrappedPushToTalkStart,
    pushToTalkStop: wrappedPushToTalkStop,
    isPTTUserSpeaking,
    resumeOutputAudio,
  };

  return (
    <GameSessionContext.Provider value={contextValue}>
      {children}
    </GameSessionContext.Provider>
  );
}

export function useGameSession() {
  const context = useContext(GameSessionContext);
  if (!context) {
    throw new Error("useGameSession must be used within a GameSessionProvider");
  }
  return context;
}
