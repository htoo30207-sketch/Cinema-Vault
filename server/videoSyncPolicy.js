export const MAX_VIDEO_SLOWDOWN_FACTOR = 1.15;

export function getVideoStretchPolicy(requestedFactor) {
  const requested = Number(requestedFactor);
  if (!Number.isFinite(requested) || requested <= 0) {
    throw new Error("Video stretch factor must be a positive finite number.");
  }
  const factor = Math.max(1, Math.min(MAX_VIDEO_SLOWDOWN_FACTOR, requested));
  return {
    factor,
    requestedFactor: requested,
    limited: requested > MAX_VIDEO_SLOWDOWN_FACTOR + 0.000001
  };
}

export function isAcceptablePerSceneVideoTiming(points, maxFactor = MAX_VIDEO_SLOWDOWN_FACTOR) {
  if (!Array.isArray(points) || points.length < 2) return false;
  for (let index = 1; index < points.length; index += 1) {
    const sourceDelta = Number(points[index].source) - Number(points[index - 1].source);
    const targetDelta = Number(points[index].target) - Number(points[index - 1].target);
    if (!Number.isFinite(sourceDelta) || !Number.isFinite(targetDelta) || sourceDelta <= 0 || targetDelta <= 0) return false;
    const factor = targetDelta / sourceDelta;
    if (factor < 1 - 0.000001 || factor > maxFactor + 0.000001) return false;
  }
  return true;
}

export function getVideoSyncStatus(videoDuration, audioDuration, toleranceSeconds = 0.12) {
  const video = Number(videoDuration);
  const audio = Number(audioDuration);
  if (!Number.isFinite(video) || !Number.isFinite(audio) || video < 0 || audio < 0) {
    throw new Error("Video and audio durations must be finite non-negative numbers.");
  }
  return audio - video > toleranceSeconds ? "video-shorter-than-narration" : "aligned";
}

export function assertAudioFitsVideo(videoDuration, audioDuration, toleranceSeconds = 0.12) {
  const status = getVideoSyncStatus(videoDuration, audioDuration, toleranceSeconds);
  if (status === "video-shorter-than-narration") {
    const video = Number(videoDuration);
    const audio = Number(audioDuration);
    throw new Error(
      "အသံကြာချိန် (" + audio.toFixed(2) + " စက္ကန့်) က Video ကြာချိန် (" +
      video.toFixed(2) + " စက္ကန့်) ထက် ပိုရှည်နေပါတယ်။ Video ကို အများဆုံး ၁၅% ပဲ နှေးခွင့်ပေးထားတဲ့အတွက် အသံကို မဖြတ်ဘဲ Auto Sync Export ကို ရပ်ထားပါတယ်။ ဇာတ်ညွှန်းကို တိုအောင်ပြင်ပါ သို့မဟုတ် Video ထပ်ထည့်ပြီး ပြန် Export လုပ်ပါ။"
    );
  }
  return true;
}
