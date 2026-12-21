import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

export async function matchNarrationScenes({ videoPath, duration, cues, workDir, run }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured for AI Scene Matching.");
  if (!Array.isArray(cues) || !cues.length) throw new Error("No narration cues were provided for AI Scene Matching.");
  const videoDuration = Number(duration);
  if (!Number.isFinite(videoDuration) || videoDuration <= 0) throw new Error("Invalid source video duration for AI Scene Matching.");
  const frameCount = Math.min(48, Math.max(24, Math.ceil(videoDuration / 8)));
  const frames = Array.from({ length: frameCount }, (_, index) => ({
    index,
    timestamp: ((index + 0.5) * videoDuration) / frameCount,
    path: path.join(workDir, "frame-" + String(index + 1).padStart(3, "0") + ".jpg")
  }));
  await mkdir(workDir, { recursive: true });
  try {
    let next = 0;
    const workers = Array.from({ length: Math.min(4, frames.length) }, async () => {
      while (next < frames.length) {
        const frame = frames[next++];
        await run("ffmpeg", [
          "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
          "-ss", frame.timestamp.toFixed(3), "-i", videoPath,
          "-frames:v", "1", "-vf", "scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2",
          "-q:v", "6", frame.path
        ], { timeoutMs: 60000 });
      }
    });
    await Promise.all(workers);
    const parts = [{
      text: [
        "You are a visual scene matcher for a Burmese movie recap editor.",
        "Each image is a sampled frame from the same source movie and has a zero-based sceneIndex and timestamp label.",
        "For every narration cue, choose the single frame that best depicts the actual visible action, people, objects, or setting described by the cue.",
        "Understand Burmese narration directly. Do not infer unseen events, motives, relationships, or emotions from text alone.",
        "Prefer a direct visual match over a merely similar mood. Do not reuse a sceneIndex for two different cues.",
        "If none of the frames is a clear visual match, omit that cue rather than guessing.",
        "Return strict JSON only in this shape: { \"matches\": [[cueIndex, sceneIndex, confidence], ...] }.",
        "Indexes are zero-based. Confidence must be between 0 and 1.",
        "NARRATION CUES: " + JSON.stringify(cues.map((cue, index) => ({ cueIndex: index, narration: String(cue.text || "").slice(0, 500) })))
      ].join("\n")
    }];
    for (const frame of frames) {
      const bytes = await readFile(frame.path);
      parts.push({ text: "sceneIndex=" + frame.index + " timestampSeconds=" + frame.timestamp.toFixed(2) });
      parts.push({ inlineData: { mimeType: "image/jpeg", data: bytes.toString("base64") } });
    }
    const model = process.env.GEMINI_SCENE_MATCH_MODEL || process.env.GEMINI_TRANSLATION_MODEL || "gemini-3.8-flash";
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json", maxOutputTokens: 8192 }
        }),
        signal: AbortSignal.timeout(150000)
      }
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error("Gemini visual scene matching failed (" + response.status + "): " + (payload?.error?.message || "AI provider error"));
    }
    const raw = (payload.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("").trim();
    if (!raw) throw new Error("Gemini returned no scene-match result.");
    let parsed;
    try {
      parsed = JSON.parse(raw.replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, ""));
    } catch {
      throw new Error("Gemini returned invalid JSON for visual scene matching.");
    }
    const candidates = Array.isArray(parsed.matches) ? parsed.matches : [];
    const normalized = candidates.map(item => {
      if (Array.isArray(item)) return { cueIndex: Number(item[0]), sceneIndex: Number(item[1]), confidence: Number(item[2]) };
      return { cueIndex: Number(item?.cueIndex), sceneIndex: Number(item?.sceneIndex), confidence: Number(item?.confidence) };
    }).filter(item =>
      Number.isInteger(item.cueIndex) && item.cueIndex >= 0 && item.cueIndex < cues.length &&
      Number.isInteger(item.sceneIndex) && item.sceneIndex >= 0 && item.sceneIndex < frames.length &&
      Number.isFinite(item.confidence) && item.confidence >= 0.58 && item.confidence <= 1
    ).sort((a, b) => b.confidence - a.confidence);
    const usedScenes = new Set();
    const usedCues = new Set();
    const matches = [];
    for (const item of normalized) {
      if (usedScenes.has(item.sceneIndex) || usedCues.has(item.cueIndex)) continue;
      usedScenes.add(item.sceneIndex);
      usedCues.add(item.cueIndex);
      matches.push(item);
    }
    return { frames, matches };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function buildSemanticSceneSegments({ frames, matches, cues, alignedSubtitles, duration }) {
  const sourceDuration = Number(duration);
  const timelineDuration = Math.max(0.1, Number(alignedSubtitles?.[alignedSubtitles.length - 1]?.endMs || 0) / 1000);
  const matchByCue = new Map((matches || []).map(item => [item.cueIndex, item]));
  const usedRanges = [];
  return cues.map((cue, index) => {
    const aligned = alignedSubtitles[index] || {};
    const targetStart = Math.max(0, Number(aligned.startMs || 0) / 1000);
    const targetEnd = Math.max(targetStart + 0.2, Number(aligned.endMs || targetStart * 1000 + 1000) / 1000);
    const targetLength = targetEnd - targetStart;
    const match = matchByCue.get(index);
    let matched = false;
    let sceneIndex = null;
    let confidence = 0;
    let sourceStart = 0;
    let sourceEnd = 0;
    if (match && frames[match.sceneIndex]) {
      const clipLength = Math.min(sourceDuration, Math.min(8, Math.max(2, targetLength)));
      sourceStart = clamp(frames[match.sceneIndex].timestamp - clipLength / 2, 0, Math.max(0, sourceDuration - clipLength));
      sourceEnd = Math.min(sourceDuration, sourceStart + clipLength);
      const overlaps = usedRanges.some(range => sourceStart < range.end - 0.25 && sourceEnd > range.start + 0.25);
      if (!overlaps && sourceEnd - sourceStart >= 0.5) {
        matched = true;
        sceneIndex = match.sceneIndex;
        confidence = match.confidence;
        usedRanges.push({ start: sourceStart, end: sourceEnd });
      }
    }
    if (!matched) {
      const clipLength = Math.min(sourceDuration, Math.max(0.5, Math.min(8, targetLength)));
      sourceStart = clamp((targetStart / timelineDuration) * sourceDuration, 0, Math.max(0, sourceDuration - clipLength));
      sourceEnd = Math.min(sourceDuration, sourceStart + clipLength);
      if (sourceEnd - sourceStart < 0.2) {
        sourceEnd = sourceDuration;
        sourceStart = Math.max(0, sourceEnd - Math.min(sourceDuration, clipLength));
      }
    }
    return {
      cueIndex: index,
      sourceStart,
      sourceEnd,
      targetStart,
      targetEnd,
      matched,
      sceneIndex,
      confidence,
      narration: String(cue.speechText || cue.text || "")
    };
  });
}
