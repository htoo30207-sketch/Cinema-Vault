import { spawn } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr.slice(-3000) || command + " exited with code " + code)));
  });
}

function timestampMs(value) {
  const match = String(value || "").match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return null;
  return ((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000) + Number(match[4].padEnd(3, "0").slice(0, 3));
}

export async function transcribeClearSpeech(videoPath) {
  const workId = randomUUID();
  const wavPath = path.join("/tmp", workId + ".wav");
  const jsonPrefix = path.join("/tmp", workId);
  const jsonPath = jsonPrefix + ".json";
  const modelPath = process.env.WHISPER_MODEL || "/opt/whisper.cpp/models/ggml-tiny.bin";
  const whisperBin = process.env.WHISPER_BIN || "/opt/whisper.cpp/build/bin/whisper-cli";
  try {
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", videoPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavPath]);
    await run(whisperBin, ["-m", modelPath, "-f", wavPath, "-oj", "-of", jsonPrefix, "-np", "-t", "2"]);
    const parsed = JSON.parse(await readFile(jsonPath, "utf8"));
    const rawSegments = Array.isArray(parsed.transcription) ? parsed.transcription : [];
    const segments = [];
    for (const segment of rawSegments) {
      const text = String(segment.text || "").replace(/\s+/g, " ").trim();
      const tokens = Array.isArray(segment.tokens) ? segment.tokens : [];
      const probabilities = tokens.map(token => Number(token.p)).filter(Number.isFinite);
      if (!text || !probabilities.length) continue;
      const confidence = probabilities.reduce((sum, value) => sum + value, 0) / probabilities.length;
      if (confidence < 0.60) continue;
      const startMs = timestampMs(segment.timestamps?.from);
      const endMs = timestampMs(segment.timestamps?.to);
      if (startMs === null || endMs === null || endMs <= startMs) continue;
      const previous = segments[segments.length - 1];
      if (previous && previous.text === text && startMs - previous.endMs <= 1500) {
        previous.endMs = endMs;
        previous.confidence = Math.round(Math.min(previous.confidence, confidence) * 100);
        continue;
      }
      segments.push({ text, startMs, endMs, confidence: Math.round(confidence * 100) });
    }
    return {
      engine: "whisper.cpp tiny multilingual",
      languageMode: "automatic multilingual detection",
      confidenceThreshold: 60,
      segments,
      acceptedSegments: segments.length,
      rejectedOrUnscoredSegments: rawSegments.length - segments.length
    };
  } finally {
    await Promise.all([wavPath, jsonPath].map(file => unlink(file).catch(() => {})));
  }
}
