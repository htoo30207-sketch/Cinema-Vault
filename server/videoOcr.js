import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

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

function parseTesseractTsv(tsv, timestampSeconds) {
  const lines = new Map();
  for (const row of tsv.split(/\r?\n/).slice(1)) {
    const columns = row.split("\t");
    if (columns.length < 12) continue;
    const confidence = Number(columns[10]);
    const word = (columns[11] || "").trim();
    if (!word || !Number.isFinite(confidence) || confidence < 0) continue;
    const key = columns.slice(2, 6).join(":");
    const entry = lines.get(key) || { words: [], confidenceTotal: 0, count: 0 };
    entry.words.push(word);
    entry.confidenceTotal += confidence;
    entry.count += 1;
    lines.set(key, entry);
  }
  return [...lines.values()]
    .map(entry => ({ text: entry.words.join(" ").replace(/\s+/g, " ").trim(), confidence: Math.round(entry.confidenceTotal / entry.count), timestampSeconds }))
    .filter(entry => entry.text.length > 1 && entry.confidence >= 80);
}

export async function extractClearSubtitleText(videoPath, intervalSeconds = 2) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-i", videoPath,
      "-vf", "fps=1/" + intervalSeconds, "-frames:v", "300", "-q:v", "3", pattern
    ]);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    const results = [];
    for (let index = 0; index < files.length; index += 1) {
      const tsv = await run("tesseract", [path.join(tempDir, files[index]), "stdout", "-l", "chi_sim+eng", "--psm", "6", "tsv"]);
      const timestampSeconds = index * intervalSeconds;
      for (const cue of parseTesseractTsv(tsv, timestampSeconds)) {
        const previous = results[results.length - 1];
        if (previous?.text === cue.text) {
          previous.lastSeenSeconds = timestampSeconds;
          previous.confidence = Math.max(previous.confidence, cue.confidence);
        } else {
          results.push({ ...cue, lastSeenSeconds: timestampSeconds });
        }
      }
    }
    return { cues: results, sampledFrames: files.length, intervalSeconds };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
