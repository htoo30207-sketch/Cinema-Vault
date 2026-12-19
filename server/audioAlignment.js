function normalizeAlignmentText(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/gu, "")
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .toLocaleLowerCase();
}

/** Map complete subtitle cues to measured provider word timestamps. */
export function alignCuesToWordTimestamps(cues, wordTimestamps) {
  if (!Array.isArray(cues) || !cues.length || !Array.isArray(wordTimestamps) || !wordTimestamps.length) return null;
  const chars = [], owners = [];
  for (const word of wordTimestamps) {
    const text = normalizeAlignmentText(word?.text);
    const startMs = Number(word?.startMs), endMs = Number(word?.endMs);
    if (!text || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    for (const char of Array.from(text)) { chars.push(char); owners.push({ startMs, endMs }); }
  }
  const transcript = chars.join("");
  if (!transcript) return null;
  let cursor = 0;
  const aligned = [];
  for (const cue of cues) {
    const target = normalizeAlignmentText(cue?.text);
    if (!target) return null;
    const found = transcript.indexOf(target, cursor);
    if (found < 0) return null;
    const first = owners[found], last = owners[found + target.length - 1];
    if (!first || !last || last.endMs <= first.startMs) return null;
    aligned.push({ ...cue, startMs: first.startMs, endMs: last.endMs });
    cursor = found + target.length;
  }
  for (let i = 1; i < aligned.length; i += 1) if (aligned[i].startMs < aligned[i - 1].endMs - 40) return null;
  return aligned;
}
