// The client secret and the browser session must agree on a model. Realtime
// sessions cannot switch models once the connection is open.
export const REALTIME_MODEL = "gpt-realtime-2.1-mini";
export const TRANSCRIPTION_MODEL = "gpt-live-transcribe";
export const SECRET_ENDPOINT = "https://api.openai.com/v1/realtime/client_secrets";
export const WEBRTC_ENDPOINT = "https://api.openai.com/v1/realtime/calls";

export function clientSecretPayload() {
  return {
    expires_after: { anchor: "created_at", seconds: 60 },
    session: {
      type: "realtime",
      model: REALTIME_MODEL,
      audio: { input: { turn_detection: null } },
    },
  };
}

export function ephemeralKey(value: unknown): string | null {
  return typeof value === "string" && /^ek_\S+$/.test(value) ? value : null;
}

// A connected peer alone does not confirm manual turns or working game tools.
export function acceptsGameHost(
  config: { audio?: { input?: { turn_detection?: unknown } }; tools?: unknown } | undefined,
  required: readonly { name: string }[],
) {
  if (config?.audio?.input?.turn_detection !== null || !Array.isArray(config.tools)) return false;
  const names = new Set(config.tools.filter(t => t?.type === "function").map(t => t.name));
  return required.length > 0 && required.every(tool => names.has(tool.name));
}

export function sessionConfig(codec: string) {
  const format = codec === "pcmu" ? { type: "audio/pcmu" as const } :
    codec === "pcma" ? { type: "audio/pcma" as const } :
      { type: "audio/pcm" as const, rate: 24000 };
  return {
    model: REALTIME_MODEL,
    tracingDisabled: true,
    config: {
      audio: {
        input: {
          format,
          transcription: { model: TRANSCRIPTION_MODEL },
          // Only a press-and-release can commit a turn in the game.
          turnDetection: null,
        },
        output: { format },
      },
    },
  };
}
