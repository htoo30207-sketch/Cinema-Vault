import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getProviderRetryDelayMs } from "./providerRetry.js";

const CHUNK_SECONDS = Math.max(10, Math.min(20, Number(process.env.OPENAI_ASR_CHUNK_SECONDS) || 15));
const GEMINI_MODELS = (process.env.GEMINI_ASR_MODELS || process.env.GEMINI_ASR_MODEL || "gemini-3.8-flash,gemini-3.7-flash,gemini-3.6-flash")
  .split(",").map(value => value.trim()).filter(Boolean);
const PROVIDERS = [
  ...(process.env.GEMINI_API_KEY ? GEMINI_MODELS.map(model => ({ name: "Google Gemini", model, kind: "gemini", apiKey: process.env.GEMINI_API_KEY })) : []),
  ...(process.env.GROQ_API_KEY ? [{ name: "Groq", model: process.env.GROQ_ASR_MODEL || "whisper-large-v3", kind: "groq", apiKey: process.env.GROQ_API_KEY }] : []),
  ...(process.env.OPENAI_API_KEY && ((!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY) || process.env.ASR_ALLOW_PAID_FALLBACK === "true")
    ? [{ name: "OpenAI", model: process.env.OPENAI_ASR_MODEL || "gpt-4o-mini-transcribe", kind: "openai", apiKey: process.env.OPENAI_API_KEY }] : [])
];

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
    const finish = error => {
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
  return { candidate: { text: normalized, startMs: Math.round(startMs), endMs: Math.round(endMs), confidence: null, verification: "needs-review" }, reason: "unscored-review" };
}

async function transcribeWithProvider(bytes, filename, provider) {
  const prompt = "Transcribe only clearly audible speech exactly in its original language and writing system. This is likely dialogue from a Chinese-language film. Preserve names, numbers, titles, and wording. Do not translate, summarize, explain, infer missing words, or add sound descriptions. If speech is not clearly intelligible, omit it.";
  let response;
  if (provider.kind === "gemini") {
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(provider.model) + ":generateContent?key=" + encodeURIComponent(provider.apiKey);
    const body = {
      contents: [{ role: "user", parts: [
        { text: prompt },
        { inlineData: { mimeType: "audio/wav", data: bytes.toString("base64") } }
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 4096 }
    };
    response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  } else {
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: "audio/wav" }), filename);
    form.set("model", provider.model);
    form.set("response_format", "json");
    form.set("prompt", prompt);
    if (provider.kind === "groq") form.set("language", process.env.GROQ_ASR_LANGUAGE || "zh");
    else {
      const languages = (process.env.OPENAI_ASR_LANGUAGES || "zh-cn").split(",").map(value => value.trim()).filter(Boolean);
      for (const language of languages) form.append("languages[]", language);
    }
    const url = provider.kind === "groq"
      ? "https://api.groq.com/openai/v1/audio/transcriptions"
      : "https://api.openai.com/v1/audio/transcriptions";
    response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + provider.apiKey }, body: form, signal: AbortSignal.timeout(120000) });
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.message || "speech transcription request failed.";
    const error = new Error(provider.name + " ASR " + provider.model + " (" + response.status + "): " + String(detail).slice(0, 500));
    error.status = response.status;
    error.retryAfter = response.headers.get("retry-after") || "";
    throw error;
  }
  const transcript = provider.kind === "gemini"
    ? (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("")
    : payload.text;
  if (typeof transcript !== "string") throw new Error(provider.name + " ASR returned no transcript text.");
  return normalizeSpeech(transcript);
}

async function transcribeChunk(bytes, filename) {
  if (!PROVIDERS.length) throw new Error("Set GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY to enable speech transcription.");
  let lastError;
  for (const provider of PROVIDERS) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const text = await transcribeWithProvider(bytes, filename, provider);
        console.info("[ASR] Provider succeeded:", provider.name, "model:", provider.model);
        return { text, provider: provider.name, model: provider.model };
      } catch (error) {
        lastError = error;
        console.warn("[ASR] Provider failed:", provider.name, "model:", provider.model, error.message || error);
        const retryable = error.status === 429 || error.status === 408 || error.status >= 500 || !error.status;
        if (!retryable || attempt === 3 || error.status === 400 || error.status === 401 || error.status === 403) break;
        const waitMs = getProviderRetryDelayMs(error.status, error.message || "", error.retryAfter || "", attempt);
        await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 30000)));
      }
    }
  }
  throw lastError || new Error("All configured ASR providers failed.");
}

async function hasAudioStream(videoPath) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "default=noprint_wrappers=1:nokey=1", videoPath], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk.toString(); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-2000); });
    child.on("error", reject);
    child.on("close", code => code !== 0 ? reject(new Error("Could not inspect source audio stream: " + stderr)) : resolve(stdout.trim().split(/\s+/u).includes("audio")));
  });
}

export async function transcribeClearSpeech(videoPath, onProgress = () => {}, resumeState = {}) {
  if (!PROVIDERS.length) throw new Error("Set GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY to enable speech transcription.");
  if (!await hasAudioStream(videoPath)) throw new Error("This video has no audio track. ASR cannot transcribe speech from a silent video.");
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-asr-"));
  try {
    const wavPattern = path.join(tempDir, "chunk-%04d.wav");
    console.info("[ASR] Extracting mono 16 kHz audio for speech transcription.");
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath, "-vn", "-af", "highpass=f=70,lowpass=f=7600,loudnorm=I=-18:TP=-2:LRA=11", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "segment", "-segment_time", String(CHUNK_SECONDS), "-reset_timestamps", "1", wavPattern], 240000);
    const files = (await readdir(tempDir)).filter(name => /^chunk-\d{4}\.wav$/u.test(name)).sort();
    if (!files.length) throw new Error("FFmpeg did not produce any audio chunks.");
    const segments = Array.isArray(resumeState.segments) ? resumeState.segments.slice() : [];
    const completedChunks = Math.max(0, Math.min(files.length, Number(resumeState.completedChunks) || 0));
    let totalAudioBytes = Number(resumeState.totalAudioBytes) || 0;
    let rejectedNonSpeech = Number(resumeState.rejectedNonSpeech) || 0;
    const providersUsed = new Set(Array.isArray(resumeState.providersUsed) ? resumeState.providersUsed : []);
    const modelsUsed = new Set(Array.isArray(resumeState.modelsUsed) ? resumeState.modelsUsed : []);
    for (let index = 0; index < files.length; index += 1) {
      const filename = files[index];
      const bytes = await readFile(path.join(tempDir, filename));
      if (index < completedChunks) continue;
      totalAudioBytes += bytes.length;
      if (bytes.length < 1024) throw new Error("ASR audio chunk " + (index + 1) + " is incomplete (" + bytes.length + " bytes); it was not silently skipped.");
      const startMs = index * CHUNK_SECONDS * 1000;
      const endMs = startMs + CHUNK_SECONDS * 1000;
      onProgress({ stage: "transcribing", progress: Math.min(95, Math.round(index / files.length * 95)), completedClips: index, totalClips: files.length });
      const result = await transcribeChunk(bytes, filename);
      providersUsed.add(result.provider); modelsUsed.add(result.model);
      const evaluated = evaluateOpenAITranscript(result.text, startMs, endMs);
      if (!evaluated.candidate) {
        if (evaluated.reason === "non-speech") rejectedNonSpeech += 1;
      } else {
        segments.push(evaluated.candidate);
      }
      const checkpoint = { completedChunks: index + 1, segments, totalAudioBytes, rejectedNonSpeech, providersUsed: Array.from(providersUsed), modelsUsed: Array.from(modelsUsed) };
      onProgress({ stage: "transcribing", progress: Math.min(95, Math.round(((index + 1) / files.length) * 95)), completedClips: index + 1, totalClips: files.length, checkpoint });
      console.info("[ASR] Chunk", index + 1, "/", files.length, "saved; manual verification required.");
    }
    onProgress({ stage: "completed", progress: 100, completedClips: files.length, totalClips: files.length });
    return {
      engine: "Google Gemini / Groq Whisper / OpenAI ASR",
      provider: Array.from(providersUsed).join(" -> "),
      model: Array.from(modelsUsed).join(" -> "),
      languageMode: process.env.GROQ_ASR_LANGUAGE || "automatic",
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
      checkpoint: { completedChunks: files.length, segments, totalAudioBytes, rejectedNonSpeech, providersUsed: Array.from(providersUsed), modelsUsed: Array.from(modelsUsed) },
      note: "Audio transcripts are unverified candidates. Every candidate requires review against the original audio; inaudible or uncertain speech is omitted."
    };
  } catch (error) {
    console.error("[ASR] speech transcription failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
