import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const CHUNK_SECONDS = Math.max(10, Math.min(20, Number(process.env.OPENAI_ASR_CHUNK_SECONDS) || 15));
const PROVIDER = process.env.GROQ_API_KEY ? "Groq" : "OpenAI";
const MODEL = PROVIDER === "Groq" ? (process.env.GROQ_ASR_MODEL || "whisper-large-v3") : (process.env.OPENAI_ASR_MODEL || "gpt-4o-mini-transcribe");
const API_URL = PROVIDER === "Groq" ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions";

function run(command, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let timedOut = false;
    let killTimer;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutMs);
    const finish = (error) => {
      clearTimeout(timeout);
      clearTimeout(killTimer);
      if (error) reject(error);
      else resolve();
    };
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
    child.on("error", finish);
    child.on("close", code => {
      if (timedOut) finish(new Error(command + " timed out."));
      else if (code === 0) finish();
      else finish(new Error(stderr.slice(-3000) || command + " exited with code " + code));
    });
  });
}

function normalizeSpeech(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/gu, " ").trim();
}

export function evaluateOpenAITranscript(text, startMs, endMs) {
  const normalized = normalizeSpeech(text);
  if (!normalized) return { candidate: null, reason: "empty" };
  const speechLabel = normalized.replace(/^[\[(]+|[\])]+$/gu, "").trim();
  if (/^(?:music(?: playing| continues| only)?|background music|instrumental music|applause|laughter|silence|inaudible|unintelligible(?: speech)?|no speech)$/iu.test(speechLabel)) {
    return { candidate: null, reason: "non-speech" };
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { candidate: null, reason: "invalid-timing" };
  }
  return {
    candidate: {
      text: normalized,
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
      confidence: null,
      verification: "needs-review"
    },
    reason: "unscored-review"
  };
}

async function transcribeChunk(bytes, filename, apiKey) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const form = new FormData();
      form.set("file", new Blob([bytes], { type: "audio/wav" }), filename);
      form.set("model", MODEL);
      form.set("response_format", "json");
      form.set("prompt", "Transcribe the audible speech exactly in its original language and writing system. This is likely dialogue from a Chinese-language film. Preserve names, numbers, titles, and wording. Do not translate, summarize, explain, infer missing words, or add sound descriptions. If speech is not intelligible, omit it.");
      if (PROVIDER === "Groq") {
        form.set("language", process.env.GROQ_ASR_LANGUAGE || "zh");
      } else {
        const languages = (process.env.OPENAI_ASR_LANGUAGES || "zh-cn").split(",").map(value => value.trim()).filter(Boolean);
        for (const language of languages) form.append("languages[]", language);
      }
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey },
        body: form,
        signal: AbortSignal.timeout(120000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = payload?.error?.message || "speech transcription request failed.";
        const error = new Error("ASR (" + response.status + "): " + detail.slice(0, 500));
        error.status = response.status;
        if ((response.status === 429 || response.status >= 500) && attempt < 5) {
          lastError = error;
          const retryText = String(detail).match(/try again in ([0-9.]+)s/i);
          const retryHeader = Number(response.headers.get("retry-after"));
          const waitMs = response.status === 429
            ? Math.min(120000, Math.max(5000, retryHeader > 0 ? retryHeader * 1000 : retryText ? Number(retryText[1]) * 1000 + 1000 : attempt * 15000))
            : attempt * 2000;
          console.warn("[ASR] Provider rate limit; retrying after", Math.ceil(waitMs / 1000), "seconds.");
          await new Promise(resolve => setTimeout(resolve, waitMs));
          continue;
        }
        throw error;
      }
      if (typeof payload.text !== "string") throw new Error("speech transcription response did not contain text.");
      return normalizeSpeech(payload.text);
    } catch (error) {
      lastError = error;
      if (attempt < 5 && (!error.status || error.status >= 500 || error.status === 429)) {
        const retryText = String(error.message || "").match(/try again in ([0-9.]+)s/i);
        const waitMs = error.status === 429
          ? Math.min(120000, Math.max(5000, retryText ? Number(retryText[1]) * 1000 + 1000 : attempt * 15000))
          : attempt * 2000;
        await new Promise(resolve => setTimeout(resolve, waitMs));
        continue;
      }
      throw error;
    }
  }
  throw lastError || new Error("ASR failed.");
}

async function hasAudioStream(videoPath) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffprobe", [
      "-v", "error", "-select_streams", "a:0",
      "-show_entries", "stream=codec_type",
      "-of", "default=noprint_wrappers=1:nokey=1", videoPath
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-2000); });
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) reject(new Error("Could not inspect source audio stream: " + stderr));
      else resolve(stdout.trim().split(/\s+/u).includes("audio"));
    });
  });
}

export async function transcribeClearSpeech(videoPath, onProgress = () => {}) {
  const apiKey = PROVIDER === "Groq" ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set GROQ_API_KEY or OPENAI_API_KEY to enable speech transcription.");
  const audioPresent = await hasAudioStream(videoPath);
  if (!audioPresent) {
    throw new Error("This video has no audio track. ASR cannot transcribe speech from a silent video. Upload the original video with its audio, or use a separate audio file.");
  }
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-" + PROVIDER.toLowerCase() + "-asr-"));
  try {
    const wavPattern = path.join(tempDir, "chunk-%04d.wav");
    console.info("[ASR] Extracting mono 16 kHz audio for speech transcription.");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vn", "-af", "highpass=f=70,lowpass=f=7600,loudnorm=I=-18:TP=-2:LRA=11",
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
      "-f", "segment", "-segment_time", String(CHUNK_SECONDS), "-reset_timestamps", "1",
      wavPattern
    ], 240000);
    const files = (await readdir(tempDir)).filter(name => /^chunk-\d{4}\.wav$/u.test(name)).sort();
    if (!files.length) throw new Error("FFmpeg did not produce any audio chunks.");
    const segments = [];
    let totalAudioBytes = 0;
    let rejectedNonSpeech = 0;
    for (let index = 0; index < files.length; index += 1) {
      const filename = files[index];
      const bytes = await readFile(path.join(tempDir, filename));
      totalAudioBytes += bytes.length;
      if (bytes.length < 1024) {
        console.warn("[ASR] Skipping an unexpectedly short audio chunk:", filename, bytes.length, "bytes");
        continue;
      }
      const startMs = index * CHUNK_SECONDS * 1000;
      const endMs = startMs + CHUNK_SECONDS * 1000;
      onProgress({ stage: "transcribing", progress: Math.min(95, Math.round(index / files.length * 95)), completedClips: index, totalClips: files.length });
      const text = await transcribeChunk(bytes, filename, apiKey);
      const evaluated = evaluateOpenAITranscript(text, startMs, endMs);
      if (!evaluated.candidate) {
        if (evaluated.reason === "non-speech") rejectedNonSpeech += 1;
        continue;
      }
      segments.push(evaluated.candidate);
      console.info("[ASR] ASR chunk", index + 1, "/", files.length, "transcribed; manual verification required.");
    }
    onProgress({ stage: "completed", progress: 100, completedClips: files.length, totalClips: files.length });
    return {
      engine: "Groq Whisper / OpenAI Transcription",
      model: MODEL,
      languageMode: PROVIDER === "Groq" ? (process.env.GROQ_ASR_LANGUAGE || "zh") : (process.env.OPENAI_ASR_LANGUAGES || "automatic"),
      chunkSeconds: CHUNK_SECONDS,
      reviewRequired: segments.length > 0,
      segments,
      candidateSegments: segments.length,
      acceptedSegments: 0,
      reviewSegments: segments.length,
      rawSegmentCount: files.length,
      extractedAudioBytes: totalAudioBytes,
      rejectedOrUnscoredSegments: rejectedNonSpeech,
      rejectedNonSpeech,
      note: "OpenAI transcript chunks have approximate chunk-level timing and no token confidence scores. Every candidate is marked needs-review and must be checked against the original audio before it can be used as verified original script."
    };
  } catch (error) {
    console.error("[ASR] speech transcription failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
