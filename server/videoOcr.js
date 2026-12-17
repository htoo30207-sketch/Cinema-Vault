import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MIN_OCR_CONFIDENCE = 80;
const MIN_CONFIRMATIONS = 2;

function appendTail(current, chunk, maxBytes) {
  return (current + chunk.toString()).slice(-maxBytes);
}

function run(command, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let killTimer;
    const timeout = setTimeout(() => {
      timedOut = true;
      console.error("[OCR] Process timed out; stopping", command, "after", timeoutMs, "ms");
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutMs);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(killTimer);
      if (error) reject(error);
      else resolve(value);
    };
    child.stdout.on("data", chunk => { stdout = appendTail(stdout, chunk, 2 * 1024 * 1024); });
    child.stderr.on("data", chunk => { stderr = appendTail(stderr, chunk, 16 * 1024); });
    child.on("error", error => finish(error));
    child.on("close", code => {
      if (timedOut) finish(new Error(command + " timed out after " + Math.round(timeoutMs / 1000) + " seconds. " + stderr.slice(-2000)));
      else if (code === 0) finish(null, stdout);
      else finish(new Error(stderr.slice(-2000) || command + " exited with code " + code));
    });
  });
}

function normalizeCue(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function comparableCue(value) {
  return normalizeCue(value).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

function cueSimilarity(left, right) {
  const a = comparableCue(left);
  const b = comparableCue(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (Math.abs(a.length - b.length) > Math.max(1, Math.ceil(Math.max(a.length, b.length) * 0.18))) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

export function parseTesseractTsv(tsv, timestampSeconds) {
  const lines = new Map();
  for (const row of tsv.split(/\r?\n/).slice(1)) {
    const columns = row.split("\t");
    if (columns.length < 12) continue;
    const confidence = Number(columns[10]);
    const word = normalizeCue(columns[11]);
    if (!word || !Number.isFinite(confidence) || confidence < 0) continue;
    const key = columns.slice(1, 5).join(":");
    const entry = lines.get(key) || { words: [], confidenceTotal: 0, count: 0 };
    entry.words.push(word);
    entry.confidenceTotal += confidence;
    entry.count += 1;
    lines.set(key, entry);
  }
  return [...lines.values()]
    .map(entry => ({
      text: normalizeCue(entry.words.join(" ")),
      confidence: Math.round(entry.confidenceTotal / entry.count),
      timestampSeconds
    }))
    // A single OCR observation is not enough to call text reliable.
    .filter(entry => entry.text.length > 1 && entry.confidence >= MIN_OCR_CONFIDENCE);
}

export async function extractClearSubtitleText(videoPath, intervalSeconds = 2, onProgress = () => {}) {
  const startedAt = Date.now();
  const overallTimeoutMs = 300000;
  const perFrameTimeoutMs = 30000;
  const remainingMs = () => overallTimeoutMs - (Date.now() - startedAt);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-filter_threads", "1", "-threads", "1", "-i", videoPath,
      // Burned-in subtitles are usually placed in the lower half of the frame.
      // Cap the OCR frame width to prevent 4K/8K sources from creating huge images.
      "-vf", "crop=iw:ih*0.5:0:ih*0.5,scale=w='min(800,iw)':h=-2:flags=bilinear,format=gray,eq=contrast=1.2:brightness=0.02,fps=1/" + intervalSeconds,
      "-frames:v", "300", "-q:v", "3", pattern
    ], 180000);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    const candidates = new Map();
    const confirmed = new Map();
    console.info("[OCR] Frames extracted", files.length, "interval", intervalSeconds, "seconds");
    onProgress({ stage: "recognizing", progress: 5, processedFrames: 0, totalFrames: files.length });

    for (let index = 0; index < files.length; index += 1) {
      const remaining = remainingMs();
      if (remaining <= 0) throw new Error("OCR exceeded the 300-second total time limit. Try a shorter clip or a larger sampling interval.");
      const timestampSeconds = index * intervalSeconds;
      const frameStartedAt = Date.now();
      const tsv = await run("tesseract", [path.join(tempDir, files[index]), "stdout", "-l", process.env.TESSERACT_LANGUAGES || "mya+chi_sim+eng", "--psm", "6", "-c", "preserve_interword_spaces=1", "tsv"], Math.min(perFrameTimeoutMs, remaining));
      onProgress({ stage: "recognizing", progress: Math.min(99, 5 + Math.floor(((index + 1) / Math.max(1, files.length)) * 94)), processedFrames: index + 1, totalFrames: files.length });
      if ((index + 1) % 5 === 0 || index === files.length - 1) {
        console.info("[OCR] Processed frame", index + 1, "of", files.length, "in", Math.round((Date.now() - frameStartedAt) / 1000), "seconds; elapsed", Math.round((Date.now() - startedAt) / 1000), "seconds; confirmed cues", confirmed.size);
      }
      const frameCues = parseTesseractTsv(tsv, timestampSeconds);
      const seenThisFrame = new Set();

      for (const cue of frameCues) {
        // Tesseract can misread one or two glyphs differently in adjacent frames.
        // Treat only near-identical, high-confidence observations as the same cue.
        let matchedKey = null;
        let matchedCandidate = null;
        let bestSimilarity = 0;
        for (const [key, candidate] of candidates) {
          if (seenThisFrame.has(key)) continue;
          if (timestampSeconds - candidate.lastSeenSeconds > intervalSeconds + 0.25) continue;
          const similarity = cueSimilarity(key, cue.text);
          if (similarity >= 0.82 && similarity > bestSimilarity) {
            matchedKey = key;
            matchedCandidate = candidate;
            bestSimilarity = similarity;
          }
        }
        const key = matchedKey || cue.text;
        seenThisFrame.add(key);
        const candidate = matchedCandidate
          ? { ...matchedCandidate, confirmations: matchedCandidate.confirmations + 1, lastSeenSeconds: timestampSeconds, confidence: Math.min(matchedCandidate.confidence, cue.confidence) }
          : { ...cue, firstSeenSeconds: timestampSeconds, lastSeenSeconds: timestampSeconds, confirmations: 1 };

        candidates.set(key, candidate);
        if (candidate.confirmations >= MIN_CONFIRMATIONS) {
          const existing = confirmed.get(key);
          if (existing) {
            existing.lastSeenSeconds = timestampSeconds;
            existing.confidence = Math.min(existing.confidence, cue.confidence);
            existing.confirmations = candidate.confirmations;
          } else {
            confirmed.set(key, {
              text: candidate.text,
              timestampSeconds: candidate.firstSeenSeconds,
              lastSeenSeconds: timestampSeconds,
              confidence: candidate.confidence,
              confirmations: candidate.confirmations,
              verification: "near-identical-high-confidence-consecutive-frames"
            });
          }
        }
      }

      // A cue absent from the current frame cannot build confidence across a gap.
      for (const [key, candidate] of candidates) {
        if (!seenThisFrame.has(key) && timestampSeconds - candidate.lastSeenSeconds > intervalSeconds + 0.25) {
          candidates.delete(key);
        }
      }
    }

    onProgress({ stage: "completed", progress: 100, processedFrames: files.length, totalFrames: files.length });
    return {
      cues: [...confirmed.values()].sort((a, b) => a.timestampSeconds - b.timestampSeconds),
      sampledFrames: files.length,
      intervalSeconds,
      confidenceThreshold: MIN_OCR_CONFIDENCE,
      minimumConfirmations: MIN_CONFIRMATIONS,
      reviewRequired: true,
      note: "Only text observed clearly in at least two consecutive sampled frames is returned. Short-lived or uncertain text is excluded."
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
