// The SDK leaves caller-provided media streams in the application's care.
export function stopInput(pc: RTCPeerConnection | null) {
  for (const sender of pc?.getSenders() ?? []) {
    const track = sender.track;
    if (track?.kind !== "audio") continue;
    track.enabled = false;
    track.stop();
  }
}

// Keep replacement tracks disabled until the original press is still active.
// Do not add an unnegotiated transceiver if the peer has already gone away.
export async function ensureVoiceTrack(
  pc: RTCPeerConnection,
  media: Pick<MediaDevices, "getUserMedia">,
  signal: AbortSignal,
): Promise<boolean> {
  const sender = pc.getSenders().find(({ track }) => !track || track.kind === "audio");
  if (!sender || signal.aborted) return false;
  if (sender.track?.readyState === "live") return true;
  const stream = await media.getUserMedia({ audio: true });
  const track = stream.getAudioTracks()[0];
  let attached = false;
  try {
    if (!track || signal.aborted) return false;
    track.enabled = false;
    await sender.replaceTrack(track);
    attached = !signal.aborted;
    return attached;
  } finally {
    for (const input of stream.getTracks()) {
      if (!attached || input !== track) input.stop();
    }
  }
}
