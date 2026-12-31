"use client";
import React, { useEffect, useRef, useState, useCallback } from "react";
import BaseGame from "./BaseGame";
import { GameProps, GameDefinitionMeta } from "./types";
import {
  useGameAgent,
  GameScenario,
  GameFinishResult,
} from "@/app/hooks/useGameAgent";
import { useGameSession } from "@/app/providers/GameSessionProvider";
import { useTranscript } from "@/app/contexts/TranscriptContext";

interface GameControlProps {
  endGame: (success: boolean, message?: string, score?: number) => void;
  updateMessage: (message: string) => void;
  updateScore?: (score: number) => void;
  startTimer?: () => void;
  gameState?: any;
  playSound?: (soundId: string) => void;
  isPTTUserSpeaking?: boolean;
  userColor?: string;
  roundIndex?: number;
  totalRounds?: number;
  resumeAllowed?: boolean;
}

function ConversationPane({
  hostLabel,
  userLabel,
  isPTTUserSpeaking,
  userActiveBubbleText,
  userHintBubbleText,
  userColor,
}: {
  hostLabel: string;
  userLabel: string;
  isPTTUserSpeaking: boolean;
  userActiveBubbleText?: string;
  userHintBubbleText?: string;
  userColor?: string;
}) {
  const { transcriptItems } = useTranscript();
  const hostScrollRef = useRef<HTMLDivElement | null>(null);

  const getLatestTranscripts = useCallback(() => {
    const hostItems = transcriptItems
      .filter(
        (item) =>
          item.role === "assistant" && item.title && item.title.trim() !== ""
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const userItems = transcriptItems
      .filter(
        (item) =>
          item.role === "user" &&
          item.title &&
          item.title.trim() !== "" &&
          item.title.trim() !== "[inaudible]" &&
          !item.title.trim().startsWith("Timeout: No user response received.")
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const latestUser = userItems[0]?.title?.startsWith(
      "Hello! I'm ready to play"
    )
      ? userHintBubbleText
      : userItems[0]?.title;
    const latestHost = hostItems[0]?.title || "";

    return { latestHost, latestUser };
  }, [transcriptItems, userHintBubbleText]);

  const { latestHost, latestUser } = getLatestTranscripts();

  useEffect(() => {
    const element = hostScrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [latestHost]);

  return (
    <div
      className="bg-gray-50 rounded-lg p-2 sm:p-4 mb-2 min-h-0 flex-1 overflow-y-auto [overflow-wrap:anywhere]"
      style={{
        backgroundColor: userColor ? `${userColor}20` : undefined,
        borderColor: userColor ? userColor : undefined,
      }}
    >
      {latestHost && (
        <div className="mb-4">
          <div className="flex justify-start gap-1">
            <div
              ref={hostScrollRef}
              className="bg-gray-100 border-2 border-gray-300 rounded-2xl rounded-bl-none p-3 sm:p-4 max-w-lg text-black max-h-[min(15rem,25dvh)] overflow-y-auto"
            >
              <div className="text-xs sm:text-sm text-gray-800 font-semibold">
                {hostLabel}:
              </div>
              <div className="text-gray-900 text-sm sm:text-base">
                {latestHost}
              </div>
            </div>
          </div>
        </div>
      )}

      {(latestUser || isPTTUserSpeaking) && (
        <div className="mb-2">
          <div className="flex justify-end gap-1">
            <div
              className="rounded-2xl rounded-br-none p-2 sm:p-4 max-w-lg text-black border-2 max-h-[min(10rem,18dvh)] overflow-y-auto"
              style={{
                backgroundColor: userColor ? `${userColor}20` : undefined,
                borderColor: userColor ? userColor : undefined,
              }}
            >
              <div className="text-xs sm:text-sm font-semibold">
                {userLabel}:
              </div>
              <div className="text-sm sm:text-base">
                {isPTTUserSpeaking
                  ? userActiveBubbleText || "🎤 Speaking..."
                  : latestUser}
              </div>
            </div>
          </div>
        </div>
      )}

      {!latestHost && !latestUser && !isPTTUserSpeaking && (
        <div className="text-center text-gray-500 text-lg">
          {userHintBubbleText || "Conversation will appear here..."}
        </div>
      )}
    </div>
  );
}

function UnifiedRuntime({
  definition,
  ...controls
}: { definition: GameDefinitionMeta } & Partial<GameControlProps>) {
  const {
    title,
    instructions,
    startDelayMs,
    startMessage,
    activeMessage,
    hostLabel,
    userLabel,
    talkButtonIdleEmoji,
    talkButtonActiveEmoji,
    talkButtonLabel,
    backgroundGradient,
    gameType,
    estimatedDuration,
    userActiveBubbleText,
    userHintBubbleText,
  } = definition;

  const {
    sessionStatus,
    isWebRTCReady,
    interrupt,
    pushToTalkStart,
    pushToTalkStop,
  } = useGameSession();
  const [isPTTUserSpeaking, setIsPTTUserSpeaking] = useState(false);
  const [isPTTDisabled, setIsPTTDisabled] = useState(false);
  const held = useRef<{ owner: string } | null>(null);
  const [micIssue, setMicIssue] = useState("");

  const { startGame } = useGameAgent({
    gameType,
    onGameStart: (_scenario: GameScenario) => {
      // Re-enable PTT at the start of a new game
      setIsPTTDisabled(false);
      controls.updateMessage?.(startMessage);
      setTimeout(() => {
        controls.startTimer?.();
        controls.updateMessage?.(activeMessage);
      }, Math.max(0, startDelayMs));
    },
    onGameFinish: (result: GameFinishResult) => {
      // Ensure local speaking state is off and stop PTT if stuck
      if (held.current) {
        held.current = null;
        setIsPTTUserSpeaking(false);
        try {
          pushToTalkStop(false).catch(() => {});
        } catch (_) {}
      }
      // Disable PTT button to prevent further input until next round
      setIsPTTDisabled(true);
      const success = result.success === true;
      const score = result.score || 0;
      const message = result.message || "Game completed!";
      controls.updateScore?.(score);
      controls.endGame?.(success, message, score);
    },
  });

  useEffect(() => {
    controls.updateMessage?.(instructions);
    const t = setTimeout(() => startGame(), 800);
    return () => clearTimeout(t);
  }, [startGame]);

  const handleTalkButtonDown = useCallback(async (owner: string) => {
    if (sessionStatus !== "CONNECTED" || !isWebRTCReady) return;
    if (isPTTDisabled) return;
    // Disable if BaseGame cooldown has not resumed
    if (controls.resumeAllowed === false) return;
    if (held.current) return;
    const press = { owner };
    held.current = press;
    setMicIssue("");
    try {
      interrupt();
      setIsPTTUserSpeaking(true);
      if (await pushToTalkStart()) return;
    } catch { /* A closing peer can interrupt a press. */ }
    if (held.current === press) {
      held.current = null;
      setIsPTTUserSpeaking(false);
      setMicIssue("Check microphone access, then hold to try again.");
    }
  }, [
    sessionStatus,
    isWebRTCReady,
    isPTTDisabled,
    controls.resumeAllowed,
    interrupt,
    pushToTalkStart,
  ]);

  const handleTalkButtonUp = useCallback(async (owner: string) => {
    if (held.current?.owner !== owner) return;
    held.current = null;
    setIsPTTUserSpeaking(false);
    try { await pushToTalkStop(); }
    catch { setMicIssue("Connection interrupted. Check the host’s reply before trying again."); }
  }, [pushToTalkStop]);

  const cancelTalk = useCallback(() => {
    if (!held.current) return;
    held.current = null;
    setIsPTTUserSpeaking(false);
    void pushToTalkStop(false).catch(() => {});
  }, [pushToTalkStop]);

  useEffect(() => {
    window.addEventListener("blur", cancelTalk);
    return () => window.removeEventListener("blur", cancelTalk);
  }, [cancelTalk]);

  return (
    <div
      className={`h-full w-full min-h-0 flex flex-col justify-center items-center bg-gradient-to-br ${backgroundGradient}`}
    >
      <div className="bg-white rounded-lg shadow-lg p-2 sm:p-4 max-w-5xl w-full flex flex-col h-[min(100%,32rem)] min-h-0">
        <div className="flex justify-between items-center mb-2 sm:mb-4">
          <div>
            <h2 className="text-lg sm:text-2xl font-bold text-gray-800">
              {title}
            </h2>
            {typeof controls.roundIndex === "number" && (
              <div className="text-xs sm:text-sm text-gray-600 mt-1">
                Round {controls.roundIndex + 1} of {controls.totalRounds || 3}
              </div>
            )}
          </div>
          <div className="text-xs sm:text-lg font-semibold text-gray-800 p-3 bg-gray-100 rounded-lg">
            Time: {controls.gameState?.timeRemaining ?? estimatedDuration}s
          </div>
        </div>

        <ConversationPane
          hostLabel={hostLabel}
          userLabel={userLabel}
          isPTTUserSpeaking={isPTTUserSpeaking}
          userActiveBubbleText={userActiveBubbleText}
          userHintBubbleText={userHintBubbleText}
          userColor={controls.userColor}
        />
        {micIssue && <p className="text-sm text-gray-800 text-center" role="status">{micIssue}</p>}
        {sessionStatus === "CONNECTED" && isWebRTCReady && (
          <button
            type="button"
            aria-pressed={isPTTUserSpeaking}
            style={{ touchAction: "none" }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              try { event.currentTarget.setPointerCapture?.(event.pointerId); }
              catch { return; }
              void handleTalkButtonDown("pointer-" + event.pointerId);
            }}
            onPointerUp={event => void handleTalkButtonUp("pointer-" + event.pointerId)}
            onPointerCancel={event => {
              if (held.current?.owner === "pointer-" + event.pointerId) cancelTalk();
            }}
            onLostPointerCapture={event => {
              if (held.current?.owner === "pointer-" + event.pointerId) cancelTalk();
            }}
            onBlur={cancelTalk}
            onKeyDown={(event) => {
              if (event.key !== " " && event.key !== "Enter") return;
              event.preventDefault();
              if (!event.repeat) void handleTalkButtonDown(event.key);
            }}
            onKeyUp={(event) => {
              if (event.key === " " || event.key === "Enter") void handleTalkButtonUp(event.key);
            }}
            disabled={isPTTDisabled || controls.resumeAllowed === false}
            className={`shrink-0 flex flex-col items-center justify-center px-6 sm:px-10 py-2 sm:py-3 mx-auto rounded-full transition-all ${
              isPTTDisabled || controls.resumeAllowed === false
                ? "bg-gray-400 text-black opacity-60 cursor-not-allowed"
                : isPTTUserSpeaking
                ? "bg-gradient-to-r from-emerald-400 via-green-400 to-teal-400 text-black shadow-lg shadow-emerald-400/30 active:scale-95 focus:outline-none focus:ring-4 focus:ring-emerald-300"
                : "bg-gradient-to-r from-emerald-400 via-green-400 to-teal-400 text-black hover:scale-105 shadow-lg shadow-emerald-400/30 focus:outline-none focus:ring-4 focus:ring-emerald-300"
            }`}
          >
            <div className="text-4xl md:text-5xl sm:md:text-6xl">
              {isPTTUserSpeaking ? talkButtonActiveEmoji : talkButtonIdleEmoji}
            </div>
            <div className="text-sm font-extrabold tracking-wide">
              {talkButtonLabel}
            </div>
          </button>
        )}
      </div>
    </div>
  );
}

export default function UnifiedGame({
  definition,
  ...props
}: GameProps & { definition: GameDefinitionMeta }) {
  const finishFnByType: Record<GameDefinitionMeta["gameType"], string> = {
    "save-their-soul": "finish_save_their_soul_game",
    "pitch-startup": "finish_pitch_startup_game",
    "excuse-the-boss": "finish_boss_excuse_game",
    "attract-the-turkey": "finish_turkey_attraction_game",
    "pwn-the-bully": "finish_bully_pwn_game",
    "explain-death": "finish_death_explanation_game",
    "advise-the-child": "finish_child_advice_game",
    "stall-the-police": "finish_police_stall_game",
    "convince-the-aliens": "finish_alien_convince_game",
    "evaluate-yourself": "finish_self_evaluation_game",
    "point-the-task": "finish_point_task_game",
    "sell-the-lemon": "finish_lemon_sale_game",
  };

  const handleTimeout = useCallback(() => {
    const finishFn = finishFnByType[definition.gameType];
    const timeoutInstruction = `Timeout: No user response received. Call ${finishFn}({success:false, score: 0, message: "No response received within time limit."}) now. Only call the function.`;
    props.sendPlayerText?.(timeoutInstruction);
  }, [props.sendPlayerText, definition.gameType]);

  return (
    <BaseGame
      title={definition.title}
      instructions={definition.instructions}
      duration={definition.estimatedDuration}
      onTimeout={handleTimeout}
      {...props}
    >
      <UnifiedRuntime definition={definition} />
    </BaseGame>
  );
}
