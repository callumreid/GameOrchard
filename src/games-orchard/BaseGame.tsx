"use client";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { GameProps, GameState } from "./types";

interface BaseGameProps extends GameProps {
  title: string;
  instructions: string;
  duration?: number; // in seconds, defaults to 10
  children: React.ReactNode;
  onTimeout?: () => void;
  roundIndex?: number;
  totalRounds?: number;
}

export default function BaseGame({
  title,
  instructions,
  duration = 10,
  onGameEnd,
  sendPlayerText,
  playSound,
  userColor,
  isPTTUserSpeaking,
  onTimeout,
  roundIndex,
  totalRounds,
  children,
}: BaseGameProps) {
  const [gameState, setGameState] = useState<GameState>({
    status: "waiting",
    timeRemaining: duration,
    score: 0,
    message: instructions,
  });

  const [showCountdown, setShowCountdown] = useState(true);
  const [countdown, setCountdown] = useState(5);
  const [timerStarted, setTimerStarted] = useState(false);
  const [showHorrorBanner, setShowHorrorBanner] = useState(false);
  const resultAccepted = useRef(false);
  const [horrorFlickerCount, setHorrorFlickerCount] = useState(0);
  const [finalResult, setFinalResult] = useState<{
    success: boolean;
    score: number;
  }>({ success: false, score: 0 });

  // Add a 3s grace period after user stops speaking before resuming timer
  const [resumeAllowed, setResumeAllowed] = useState(true);
  const prevSpeakingRef = useRef<boolean>(false);
  const resumeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const wasSpeaking = prevSpeakingRef.current;
    if (wasSpeaking && !isPTTUserSpeaking) {
      setResumeAllowed(false);
      if (resumeTimeoutRef.current) {
        clearTimeout(resumeTimeoutRef.current);
      }
      resumeTimeoutRef.current = setTimeout(() => {
        setResumeAllowed(true);
      }, 3000);
    }
    prevSpeakingRef.current = !!isPTTUserSpeaking;

    return () => {
      if (resumeTimeoutRef.current) {
        clearTimeout(resumeTimeoutRef.current);
        resumeTimeoutRef.current = null;
      }
    };
  }, [isPTTUserSpeaking]);

  // Countdown before game starts
  useEffect(() => {
    if (showCountdown && countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown(countdown - 1);
        if (playSound) {
          playSound("countdown-beep");
        }
      }, 1000);
      return () => clearTimeout(timer);
    } else if (showCountdown && countdown === 0) {
      setShowCountdown(false);
      startGame();
    }
  }, [countdown, showCountdown, playSound]);

  // Game timer - only runs when timer is explicitly started
  useEffect(() => {
    if (
      gameState.status === "playing" &&
      gameState.timeRemaining > 0 &&
      timerStarted &&
      !isPTTUserSpeaking &&
      resumeAllowed
    ) {
      const timer = setTimeout(() => {
        setGameState((prev) => ({
          ...prev,
          timeRemaining: prev.timeRemaining - 1,
        }));
      }, 1000);
      return () => clearTimeout(timer);
    } else if (
      gameState.status === "playing" &&
      gameState.timeRemaining === 0 &&
      timerStarted && !resultAccepted.current &&
      resumeAllowed
    ) {
      if (onTimeout) {
        onTimeout();
      }
      endGame(false, "Time's up!");
    }
  }, [
    gameState.status,
    gameState.timeRemaining,
    timerStarted,
    isPTTUserSpeaking,
    resumeAllowed,
    onTimeout,
  ]);

  const startGame = useCallback(() => {
    setGameState((prev) => ({
      ...prev,
      status: "playing",
      // Don't set message here - let the game component handle it
    }));

    if (sendPlayerText) {
      // Add round context now. UnifiedRuntime requests the host reply with
      // its explicit start tool message after the existing 800 ms delay.
      sendPlayerText(`${title} begins now! ${instructions}`, { triggerResponse: false });
    }

    if (playSound) {
      playSound("game-start");
    }
  }, [title, instructions, sendPlayerText, playSound]);

  const endGame = useCallback(
    (success: boolean, message?: string, score?: number) => {
      // A second finish tool call must not award this same round twice.
      if (resultAccepted.current) return;
      resultAccepted.current = true;
      const finalScore = score ?? gameState.score;
      const timeElapsed = duration - gameState.timeRemaining;

      // Pause the game timer immediately on finish
      setTimerStarted(false);

      // Store final result
      setFinalResult({ success, score: finalScore });

      // Start horror sequence
      setShowHorrorBanner(true);

      // Flicker effect
      let currentFlicker = 0;
      const flickerInterval = setInterval(() => {
        setHorrorFlickerCount((prev) => prev + 1);
        currentFlicker++;

        if (currentFlicker >= 8) {
          // 8 flickers
          clearInterval(flickerInterval);
        }
      }, 150); // Flicker every 150ms

      if (playSound) {
        playSound(success ? "game-win" : "game-lose");
      }

      // Hide horror banner and end game after 6 seconds
      setTimeout(() => {
        setShowHorrorBanner(false);
        setHorrorFlickerCount(0);

        setGameState((prev) => ({
          ...prev,
          status: success ? "completed" : "failed",
          score: finalScore,
          message:
            message || (success ? "Well done!" : "Better luck next time!"),
        }));

        onGameEnd({
          success,
          score: finalScore,
          message: message,
          timeElapsed,
        });
      }, 6000);
    },
    [gameState.score, gameState.timeRemaining, duration, onGameEnd, playSound]
  );

  // Provide game control functions to children
  const gameControls = {
    endGame,
    updateScore: (score: number) =>
      setGameState((prev) => ({ ...prev, score })),
    updateMessage: (message: string) =>
      setGameState((prev) => ({ ...prev, message })),
    startTimer: () => setTimerStarted(true),
    resumeAllowed,
    gameState,
    sendPlayerText,
    playSound,
    userColor,
  };

  if (showCountdown) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-2 text-white">
        <h1 className="text-2xl sm:text-4xl font-bold mb-8 text-shadow-lg">
          {title}
        </h1>
        <div className="text-4xl sm:text-8xl font-bold mb-4">{countdown}</div>
        <p className="text-sm sm:text-xl text-center max-w-md text-shadow-md">
          {instructions}
        </p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full overflow-hidden">
      {/* Normal Game UI - Hidden when horror banner is active */}
      <div
        className={`flex flex-col h-full text-white ${
          showHorrorBanner ? "hidden" : ""
        }`}
      >
        {/* Game Area */}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-2 sm:p-4">
          {React.cloneElement(
            children as React.ReactElement<any>,
            {
              ...(gameControls as any),
              roundIndex,
              totalRounds,
            } as any
          )}
        </div>

        {/* Status Message */}
        {/* <div className="p-4 bg-black bg-opacity-20 text-center">
          <p className="text-lg">{gameState.message}</p>
          {gameState.status === "playing" && (
            <div className="mt-2">
              <div className="h-2 bg-white bg-opacity-30 rounded-full overflow-hidden">
                <div
                  className="h-full bg-yellow-400 transition-all duration-1000 ease-linear"
                  style={{
                    width: `${(gameState.timeRemaining / duration) * 100}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div> */}
      </div>

      {/* Horror Banner - Full Screen Takeover */}
      {showHorrorBanner &&
        (() => {
          return (
            <div
              className={`fixed inset-0 w-screen h-full flex items-center justify-center z-[999999] transition-colors duration-[50ms] ${
                horrorFlickerCount % 2 === 0 ? "bg-black" : "bg-white"
              }`}
            >
              {horrorFlickerCount >= 8 && (
                <div className="w-full h-full flex items-center justify-center">
                  <div
                    className={`text-black text-4xl sm:text-6xl font-black border-[10px] border-black rounded-[20px] min-h-[min(500px,96dvh)] flex flex-col justify-center items-center text-center p-4 sm:p-[40px] max-w-[95%] ${
                      finalResult.success ? "bg-[#00ff00]" : "bg-[#ff0000]"
                    }`}
                  >
                    <div className="text-[min(6rem,15dvh)] sm:text-10xl mb-[min(30px,4dvh)]">
                      {finalResult.success ? "🏆" : "😢"}
                    </div>
                    <div className="text-[min(2.25rem,8vw,8dvh)] sm:text-6xl font-black leading-[1.2]">
                      {finalResult.success ? "WINNER WINNER" : "LOSER LOSER"}
                    </div>
                    <div className="text-[min(2.25rem,8vw,8dvh)] sm:text-6xl font-black leading-[1.2]">
                      {finalResult.success
                        ? "CHICKEN DINNER!"
                        : "CHICKEN HOOSIER!"}
                    </div>
                    <div className="text-3xl sm:text-4xl mt-[30px]">
                      Score: {finalResult.score}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
    </div>
  );
}
