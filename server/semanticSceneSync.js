/**
 * Ordered semantic scene matching for narration-led recap exports.
 *
 * The caller supplies chronological source scenes with visual descriptions and
 * narration cues. This module chooses a strictly increasing, non-repeating
 * scene sequence. It never reorders source footage or reuses a scene.
 */
const normalize = value => String(value || "")
  .normalize("NFKC")
  .toLocaleLowerCase()
  .replace(/[\u200B-\u200D\uFEFF]/gu, "")
  .replace(/[\s\p{P}\p{S}]/gu, " ")
  .trim();

function tokenSet(value) {
  return new Set(normalize(value).split(/\s+/u).filter(token => Array.from(token).length > 1));
}

function overlapScore(left, right) {
  const a = tokenSet(left);
  const b = tokenSet(right);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const token of a) if (b.has(token)) common += 1;
  return common / Math.sqrt(a.size * b.size);
}

/**
 * Match cues to chronological scenes using model-provided semantic relevance.
 * relevanceByCue[i][j] is a 0..1 score from visual-language analysis.
 * Dynamic programming enforces one unique scene per cue in source order.
 */
export function assignScenesInSourceOrder(scenes, cues, relevanceByCue, options = {}) {
  if (!Array.isArray(scenes) || !Array.isArray(cues) || !Array.isArray(relevanceByCue)) {
    throw new Error("Scene matching requires scenes, narration cues, and relevance scores.");
  }
  if (!cues.length) return [];
  if (scenes.length < cues.length) {
    throw new Error("Video တွင် Narration စာကြောင်းတိုင်းအတွက် သီးခြား Scene မလုံလောက်ပါ။ Scene ပြန်မသုံးဘဲ Export မလုပ်နိုင်ပါ။");
  }
  const threshold = Number.isFinite(options.minimumScore) ? options.minimumScore : 0.35;
  const n = cues.length;
  const m = scenes.length;
  const dp = Array.from({ length: n }, () => Array(m).fill(-Infinity));
  const back = Array.from({ length: n }, () => Array(m).fill(-1));
  const scoreAt = (i, j) => {
    const raw = Number(relevanceByCue[i]?.[j]);
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
  };

  for (let j = 0; j < m; j += 1) dp[0][j] = scoreAt(0, j);
  for (let i = 1; i < n; i += 1) {
    let bestScore = -Infinity;
    let bestIndex = -1;
    for (let j = 0; j < m; j += 1) {
      const previousIndex = j - 1;
      if (previousIndex >= 0 && dp[i - 1][previousIndex] > bestScore) {
        bestScore = dp[i - 1][previousIndex];
        bestIndex = previousIndex;
      }
      if (bestIndex >= 0) {
        dp[i][j] = bestScore + scoreAt(i, j);
        back[i][j] = bestIndex;
      }
    }
  }

  let end = -1;
  let best = -Infinity;
  for (let j = 0; j < m; j += 1) {
    if (dp[n - 1][j] > best) {
      best = dp[n - 1][j];
      end = j;
    }
  }
  if (end < 0) throw new Error("Narration နဲ့ Video Scene ကို အစဉ်လိုက် ချိတ်ဆက်လို့မရပါ။");

  const indexes = Array(n);
  for (let i = n - 1, j = end; i >= 0; i -= 1) {
    indexes[i] = j;
    j = back[i][j];
  }

  const assignments = indexes.map((sceneIndex, cueIndex) => ({
    cueIndex,
    sceneIndex,
    scene: scenes[sceneIndex],
    cue: cues[cueIndex],
    relevance: scoreAt(cueIndex, sceneIndex)
  }));
  const weak = assignments.filter(item => item.relevance < threshold);
  if (weak.length) {
    const cueNumbers = weak.map(item => item.cueIndex + 1).join(", ");
    throw new Error("Narration နဲ့ ကိုက်ညီတဲ့ Video Scene မတွေ့ပါ (စာကြောင်း " + cueNumbers + ")။ မသက်ဆိုင်တဲ့မြင်ကွင်းကို အစားထိုးမပြဘဲ Export ကို ရပ်ထားပါတယ်။");
  }
  return assignments;
}

/** Validate source intervals are chronological, non-overlapping and unique. */
export function validateUniqueSceneIntervals(assignments) {
  if (!Array.isArray(assignments)) return false;
  let previousEnd = -Infinity;
  const used = new Set();
  for (const item of assignments) {
    const scene = item?.scene;
    const start = Number(scene?.startSeconds);
    const end = Number(scene?.endSeconds);
    const key = String(scene?.id ?? item?.sceneIndex);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
    if (start < previousEnd - 0.001 || used.has(key)) return false;
    used.add(key);
    previousEnd = end;
  }
  return true;
}
