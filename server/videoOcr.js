import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MIN_OCR_CONFIDENCE = 90;
const MIN_CONFIRMATIONS = 2;

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(stdout) : reject(new Error(stderr.slice(-2000) || command + " exited with code " + code)));
  });
}

function normalizeCue(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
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

export async function extractClearSubtitleText(videoPath, intervalSeconds = 2) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-i", videoPath,
      // Burned-in subtitles are usually placed in the lower half of the frame.
      // Crop and upscale that region before OCR so small Chinese glyphs remain legible.
      "-vf", "crop=iw:ih*0.5:0:ih*0.5,scale=iw*2:ih*2:flags=lanczos,format=gray,eq=contrast=1.2:brightness=0.02,fps=1/" + intervalSeconds,
      "-frames:v", "300", "-q:v", "3", pattern
    ]);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    const candidates = new Map();
    const confirmed = new Map();

    for (let index = 0; index < files.length; index += 1) {
      const timestampSeconds = index * intervalSeconds;
      const tsv = await run("tesseract", [path.join(tempDir, files[index]), "stdout", "-l", "chi_sim+eng", "--psm", "6", "tsv"]);
      const frameCues = parseTesseractTsv(tsv, timestampSeconds);
      const seenThisFrame = new Set();

      for (const cue of frameCues) {
        const key = cue.text;
        seenThisFrame.add(key);
        const previous = candidates.get(key);
        const isAdjacent = previous && timestampSeconds - previous.lastSeenSeconds <= intervalSeconds + 0.25;
        const candidate = isAdjacent
          ? { ...previous, confirmations: previous.confirmations + 1, lastSeenSeconds: timestampSeconds, confidence: Math.min(previous.confidence, cue.confidence) }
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
              text: cue.text,
              timestampSeconds: candidate.firstSeenSeconds,
              lastSeenSeconds: timestampSeconds,
              confidence: candidate.confidence,
              confirmations: candidate.confirmations,
              verification: "repeated-in-consecutive-frames"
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
