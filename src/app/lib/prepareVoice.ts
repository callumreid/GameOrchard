// Use fixed local messages. Never surface an upstream body or raw SDK error.
export class VoiceServiceError extends Error {
  constructor(status?: number) {
    super(status === 429
      ? "The game host is busy. Try again in a few minutes."
      : "The game host is unavailable. Try again later.");
  }
}

// Only called from an explicit tap. Holding a mic permission prompt open or
// declining it must not request a paid session. Keep tracks muted until PTT.
export async function prepareVoice(
  signal: AbortSignal,
  media: Pick<MediaDevices, "getUserMedia">,
  request: typeof fetch,
  url: string,
) {
  signal.throwIfAborted();
  const stream = await media.getUserMedia({ audio: true });
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    const tracks = stream.getAudioTracks();
    if (!tracks.length || tracks[0].readyState === "ended") {
      throw new DOMException("No audio input", "NotFoundError");
    }
    tracks.forEach((track) => { track.enabled = false; });
    signal.addEventListener("abort", stop, { once: true });
    const response = await request(url, { cache: "no-store", signal });
    if (!response.ok) throw new VoiceServiceError(response.status);
    const key = (await response.json())?.client_secret?.value;
    if (typeof key !== "string" || !key.trim()) throw new VoiceServiceError();
    signal.throwIfAborted();
    return { stream, key };
  } catch (error) {
    signal.removeEventListener("abort", stop);
    stop();
    throw error;
  }
}
