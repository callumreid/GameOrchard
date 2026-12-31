import { useCallback, useRef, useState, useEffect } from "react";
import {
  RealtimeSession,
  RealtimeAgent,
  OpenAIRealtimeWebRTC,
} from "@openai/agents/realtime";

import { acceptsGameHost, sessionConfig, WEBRTC_ENDPOINT } from "../lib/realtimeConfig";
import { VoiceServiceError } from "../lib/prepareVoice";
import { ensureVoiceTrack, stopInput } from "../lib/voiceTrack";
import { applyCodecPreferences } from "../lib/codecUtils";
import { useEvent } from "../contexts/EventContext";
import { useHandleSessionHistory } from "./useHandleSessionHistory";
import { usePermissions } from "./usePermissions";
import { SessionStatus } from "../types";

export interface RealtimeSessionCallbacks {
  onFirstExchange?: () => void;
  onFirstCommit?: () => void;
  onConnectionChange?: (status: SessionStatus) => void;
  onAgentHandoff?: (agentName: string) => void;
}

export interface ConnectOptions {
  getEphemeralKey: () => Promise<string>;
  initialAgents: RealtimeAgent[];
  audioElement?: HTMLAudioElement;
  mediaStream?: MediaStream;
  signal?: AbortSignal;
  extraContext?: Record<string, any>;
  outputGuardrails?: any[];
}

export function useRealtimeSession(callbacks: RealtimeSessionCallbacks = {}) {
  const sessionRef = useRef<RealtimeSession | null>(null);
  const [status, setStatus] = useState<SessionStatus>("DISCONNECTED");
  const { logClientEvent } = useEvent();
  const { checkSecureContext } = usePermissions();

  // Keep a handle to the active RTCPeerConnection used by the SDK transport so
  // we can manipulate the outbound microphone track when the app backgrounds.
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const press = useRef<AbortController | null>(null);
  const transmitting = useRef(false);
  // Keep a reference to the SDK's output audio element to resume playback on user gesture
  const outputAudioElementRef = useRef<HTMLAudioElement | null>(null);

  // Tracks whether a game started/finished so we can enforce finish_* tool calls
  const gameStateRef = useRef<{
    currentStartFunction: string | null;
    currentFinishFunction: string | null;
    finishCalled: boolean;
    enforcementSent: boolean;
  }>({
    currentStartFunction: null,
    currentFinishFunction: null,
    finishCalled: false,
    enforcementSent: false,
  });

  const updateStatus = useCallback(
    (s: SessionStatus) => {
      setStatus(s);
      callbacks.onConnectionChange?.(s);
      logClientEvent({}, s);
    },
    [callbacks]
  );

  const { logServerEvent } = useEvent();

  const historyHandlers = useHandleSessionHistory().current;

  function extractGameSuffixFromStart(fnName?: string | null): string | null {
    if (!fnName) return null;
    const m = fnName.match(/^start_(.*)_game$/);
    return m ? m[1] : null;
  }

  function extractGameSuffixFromFinish(fnName?: string | null): string | null {
    if (!fnName) return null;
    const m = fnName.match(/^finish_(.*)_game$/);
    return m ? m[1] : null;
  }

  function containsCelebrationOrJudgement(text: string): boolean {
    const t = text.toLowerCase();
    return (
      /ho+ra+y/.test(t) || // HOOOOOORAYYYY variants
      /bo+o+/.test(t) || // BOOOOO variants
      t.includes("unicorn alert") ||
      t.includes("big dogs bark") ||
      t.includes("soul saved") ||
      t.includes("vests exploding") ||
      t.includes("you win") ||
      t.includes("you lose")
    );
  }

  async function enforceFinishIfNeeded(text: string) {
    const state = gameStateRef.current;
    if (!state.currentFinishFunction) return;
    if (state.finishCalled) return;
    if (state.enforcementSent) return;
    if (!containsCelebrationOrJudgement(text)) return;

    try {
      // Stop current output and instruct the agent to call the finish tool only
      sessionRef.current?.interrupt();
      const finishFn = state.currentFinishFunction;
      // Provide a terse corrective instruction
      sessionRef.current?.sendMessage(
        `Call ${finishFn}({success, score, message}) now. Only call the function, no additional words.`
      );
      state.enforcementSent = true;
    } catch {
      console.warn("Could not request a game result");
    }
  }

  // A non-empty microphone transcription followed by a host response.
  // Keep only the state of this sequence. Do not send or store the words here.
  const exchange = useRef<"waiting" | "heard" | "done">("waiting");
  const committed = useRef(false);
  function handleTransportEvent(event: any) {
    if (committed.current && exchange.current === "waiting" &&
        event.type === "conversation.item.input_audio_transcription.completed" &&
        typeof event.transcript === "string" && event.transcript.trim()) {
      exchange.current = "heard";
    } else if (exchange.current === "heard" &&
        (event.type === "response.audio_transcript.done" ||
         event.type === "response.output_audio_transcript.done") &&
        typeof event.transcript === "string" && event.transcript.trim()) {
      exchange.current = "done";
      callbacks.onFirstExchange?.();
    }
    // Handle additional server events that aren't managed by the session
    switch (event.type) {
      case "conversation.item.input_audio_transcription.completed": {
        historyHandlers.handleTranscriptionCompleted(event);
        break;
      }
      case "response.output_audio_transcript.done":
      case "response.audio_transcript.done": {
        historyHandlers.handleTranscriptionCompleted(event);
        break;
      }
      case "response.output_audio_transcript.delta":
      case "response.audio_transcript.delta": {
        historyHandlers.handleTranscriptionDelta(event);
        break;
      }
      default: {
        logServerEvent(event);
        break;
      }
    }
  }

  const codecParamRef = useRef<string>(
    (typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("codec") ?? "opus"
      : "opus"
    ).toLowerCase()
  );

  // Wrapper to pass current codec param
  const applyCodec = useCallback(
    (pc: RTCPeerConnection) => applyCodecPreferences(pc, codecParamRef.current),
    []
  );

  // Register before connect, so an early transport event cannot race a render.
  function bindSession(session: RealtimeSession) {
    // Log server errors
    session.on("error", () => {
      if (sessionRef.current !== session) return;
      logServerEvent({
        type: "error",
        message: "Voice service error",
      });
    });

    // history events
    session.on("agent_handoff", (_context, _from, to) => {
      if (sessionRef.current !== session) return;
      callbacks.onAgentHandoff?.(to.name);
    });

    // Wrap tool events to maintain game state for finish enforcement
    session.on(
      "agent_tool_start",
      (details: any, agent: any, fn: any) => {
        if (sessionRef.current !== session) return;
        const fnName: string | undefined = fn?.name;
        const startSuffix = extractGameSuffixFromStart(fnName ?? null);
        if (startSuffix) {
          gameStateRef.current.currentStartFunction = `start_${startSuffix}_game`;
          gameStateRef.current.currentFinishFunction = `finish_${startSuffix}_game`;
          gameStateRef.current.finishCalled = false;
          gameStateRef.current.enforcementSent = false;
        }
        historyHandlers.handleAgentToolStart(details, agent, fn);
      }
    );

    session.on(
      "agent_tool_end",
      (details: any, agent: any, fn: any, result: any) => {
        if (sessionRef.current !== session) return;
        const fnName: string | undefined = fn?.name;
        const finishSuffix = extractGameSuffixFromFinish(fnName ?? null);
        if (finishSuffix) {
          // Mark finished and clear enforcement flag
          gameStateRef.current.finishCalled = true;
          gameStateRef.current.enforcementSent = false;
        }
        historyHandlers.handleAgentToolEnd(details, agent, fn, result);
      }
    );

    session.on("history_updated", (items: any[]) => {
      if (sessionRef.current !== session) return;
      // Check for celebratory text before finish tool call
      try {
        items.forEach((item: any) => {
          if (!item || item.type !== "message" || item.role !== "assistant")
            return;
          const content: any[] = item.content ?? [];
          const text = content
            .map((c: any) => (c?.type === "output_text" || c?.type === "text" ? c.text ?? "" : ""))
            .filter(Boolean)
            .join("\n");
          if (text) enforceFinishIfNeeded(text);
        });
      } catch {
        console.error("Could not process the updated round");
      }
      historyHandlers.handleHistoryUpdated(items);
    });

    session.on("history_added", (item: any) => {
      if (sessionRef.current !== session) return;
      try {
        if (item && item.type === "message" && item.role === "assistant") {
          const content: any[] = item.content ?? [];
          const text = content
            .map((c: any) => (c?.type === "output_text" || c?.type === "text" ? c.text ?? "" : ""))
            .filter(Boolean)
            .join("\n");
          if (text) enforceFinishIfNeeded(text);
        }
      } catch {
        console.error("Could not process the new turn");
      }
      historyHandlers.handleHistoryAdded(item);
    });

    session.on(
      "guardrail_tripped",
      historyHandlers.handleGuardrailTripped
    );

    // additional transport events
    session.on("transport_event", event => {
      if (sessionRef.current === session) handleTransportEvent(event);
    });
  }

  const connect = useCallback(
    async ({
      getEphemeralKey,
      initialAgents,
      audioElement,
      mediaStream,
      signal,
      extraContext,
      outputGuardrails,
    }: ConnectOptions) => {
      if (sessionRef.current) return; // already connected

      if (!checkSecureContext()) throw new Error("Secure context required");
      signal?.throwIfAborted();
      exchange.current = "waiting";
      committed.current = false;
      updateStatus("CONNECTING");

      const ek = await getEphemeralKey();
      signal?.throwIfAborted();
      const rootAgent = initialAgents[0];

      const transport = new OpenAIRealtimeWebRTC({
        baseUrl: WEBRTC_ENDPOINT,
        audioElement,
        mediaStream,
        changePeerConnection: async (pc: RTCPeerConnection) => {
          signal?.throwIfAborted();
          applyCodec(pc);
          pcRef.current = pc;
          return pc;
        },
      });
      const session = new RealtimeSession(rootAgent, {
        ...sessionConfig(codecParamRef.current),
        transport,
        // Add a lightweight guardrail that nudges the agent to call the finish_* tool
        outputGuardrails: outputGuardrails ?? [],
        context: extraContext ?? {},
      });

      sessionRef.current = session;
      bindSession(session);
      // SDK 0.25 may resolve connect() after 5s without a session.updated.
      // Only this attempt's first acknowledgement can unlock Start.
      let accepted: boolean | undefined;
      session.on("transport_event", (event: any) => {
        if (event.type === "session.updated" && accepted === undefined && sessionRef.current === session) {
          accepted = acceptsGameHost(event.session, rootAgent.tools);
        }
      });
      session.mute(true);
      try {
        await session.connect({ apiKey: ek });
        // WebRTC may resolve the SDK's listener before invoking our listener
        // for the same message. Let that message finish dispatching.
        if (accepted === undefined) await new Promise<void>(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
        if (sessionRef.current !== session) {
          session.close();
          throw new DOMException("Session replaced", "AbortError");
        }
        if (!accepted || transport.status !== "connected") throw new VoiceServiceError();
        outputAudioElementRef.current = audioElement ?? null;
        transport.on("connection_change", (state) => {
          if (state !== "disconnected" || sessionRef.current !== session) return;
          disconnect();
        });
        updateStatus("CONNECTED");
      } catch (error) {
        if (sessionRef.current === session) {
          sessionRef.current = null;
          stopInput(pcRef.current);
          pcRef.current = null;
          session.close();
        }
        throw error;
      }
    },
    [callbacks, updateStatus, checkSecureContext]
  );

  const disconnect = useCallback(() => {
    press.current?.abort();
    press.current = null;
    transmitting.current = false;
    const session = sessionRef.current;
    sessionRef.current = null;
    stopInput(pcRef.current);
    pcRef.current = null;
    // Best effort only. The channel may already be closed.
    try { session?.interrupt(); } catch { /* Continue local teardown. */ }
    session?.close();
    outputAudioElementRef.current = null;
    updateStatus("DISCONNECTED");
  }, [updateStatus]);

  const assertconnected = () => {
    if (!sessionRef.current) throw new Error("RealtimeSession not connected");
  };

  /* ----------------------- message helpers ------------------------- */

  const interrupt = useCallback(() => {
    sessionRef.current?.interrupt();
  }, []);

  const sendUserText = useCallback((text: string, options?: { triggerResponse?: boolean }) => {
    assertconnected();
    sessionRef.current!.transport.sendMessage(text, {}, options);
  }, []);

  const sendEvent = useCallback((ev: any) => {
    sessionRef.current?.transport.sendEvent(ev);
  }, []);

  const mute = useCallback((m: boolean) => {
    sessionRef.current?.mute(m);
  }, []);

  const pauseMicHardware = useCallback(async () => {
    press.current?.abort();
    press.current = null;
    transmitting.current = false;
    sessionRef.current?.mute(true);
    stopInput(pcRef.current);
  }, []);

  /**
   * Resume output audio element playback on a user gesture (e.g., PTT press),
   * which is required on iOS after backgrounding.
   */
  const resumeOutputAudio = useCallback(() => {
    const el = outputAudioElementRef.current;
    if (!el) return;
    try {
      el.muted = false;
      el.play().catch(() => {});
    } catch (_) {}
  }, []);

  const pushToTalkStart = useCallback(async () => {
    const session = sessionRef.current;
    const pc = pcRef.current;
    if (!session || !pc || press.current) return false;
    resumeOutputAudio();
    const controller = new AbortController();
    press.current = controller;
    try {
      const ready = await ensureVoiceTrack(pc, navigator.mediaDevices, controller.signal);
      if (!ready || controller.signal.aborted || sessionRef.current !== session) return false;
      session.transport.sendEvent({ type: "input_audio_buffer.clear" });
      session.mute(false);
      transmitting.current = true;
      return true;
    } catch {
      return false;
    } finally {
      if (!transmitting.current && press.current === controller) press.current = null;
    }
  }, [resumeOutputAudio]);

  const pushToTalkStop = useCallback(async (commit = true) => {
    press.current?.abort();
    press.current = null;
    const session = sessionRef.current;
    if (!session || !transmitting.current) return;
    transmitting.current = false;
    session.mute(true);
    if (!commit) {
      session.transport.sendEvent({ type: "input_audio_buffer.clear" });
      return;
    }
    session.transport.sendEvent({ type: "input_audio_buffer.commit" });
    if (!committed.current) {
      committed.current = true;
      callbacks.onFirstCommit?.();
    }
    session.transport.sendEvent({ type: "response.create" });
  }, [callbacks]);

  useEffect(() => () => {
    press.current?.abort();
    const session = sessionRef.current;
    sessionRef.current = null;
    stopInput(pcRef.current);
    // Best effort only. The channel may already be closed.
    try { session?.interrupt(); } catch { /* Continue local teardown. */ }
    session?.close();
  }, []);

  return {
    status,
    connect,
    disconnect,
    sendUserText,
    sendEvent,
    mute,
    pushToTalkStart,
    pushToTalkStop,
    interrupt,
    pauseMicHardware,
    resumeOutputAudio,
  } as const;
}
