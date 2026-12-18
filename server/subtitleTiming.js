export function buildSubtitleTimingsFromAudioTracks(subtitles, tracks) {
  if (!Array.isArray(subtitles) || !Array.isArray(tracks) ||
      subtitles.length < 1 || tracks.length !== subtitles.length) return null;

  const aligned = [];
  let previousEndMs = -1;
  for (let index = 0; index < tracks.length; index += 1) {
    const track = tracks[index];
    const startSeconds = Number(track?.startSeconds);
    const endSeconds = Number(track?.endSeconds);
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) ||
        startSeconds < 0 || endSeconds <= startSeconds) return null;

    const startMs = Math.round(startSeconds * 1000);
    const endMs = Math.round(endSeconds * 1000);
    if (startMs < previousEndMs - 50) return null;
    aligned.push({ startMs, endMs, text: subtitles[index]?.text });
    previousEndMs = endMs;
  }
  return aligned;
}
