export function buildAudioTrackTimeline(durations, settings = []) {
  if (!Array.isArray(durations) || durations.length < 1 || durations.length > 10) {
    throw new Error("Audio timeline requires between 1 and 10 tracks.");
  }
  let cursor = 0;
  const tracks = durations.map((rawDuration, index) => {
    const duration = Number(rawDuration);
    const setting = settings[index] || {};
    const rawStart = setting.startSeconds;
    const startSeconds = rawStart === null || rawStart === undefined || rawStart === "" ? cursor : Number(rawStart);
    const volume = Number(setting.volume ?? 1);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Audio track " + (index + 1) + " has an invalid duration.");
    if (!Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > 3600) throw new Error("Audio track " + (index + 1) + " start time must be 0–3600 seconds.");
    if (!Number.isFinite(volume) || volume < 0 || volume > 2) throw new Error("Audio track " + (index + 1) + " volume must be 0–200%.");
    const endSeconds = startSeconds + duration;
    if (endSeconds > 3600) throw new Error("The combined uploaded audio timeline cannot exceed 60 minutes.");
    cursor = Math.max(cursor, endSeconds);
    return { index, startSeconds, duration, endSeconds, volume };
  });
  return { tracks, duration: Math.max(...tracks.map(track => track.endSeconds)) };
}
