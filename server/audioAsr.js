import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getProviderRetryDelayMs } from "./providerRetry.js";

const CHUNK_SECONDS = Math.max(10, Math.min(20, Number(process.env.OPENAI_ASR_CHUNK_SECONDS) || 15));
const PROVIDER = process.env.GEMINI_API_KEY ? "Gemini" : process.env.GROQ_API_KEY ? "Groq" : "OpenAI";
const MODEL = PROVIDER === "Gemini" ? (process.env.GEMINI_ASR_MODEL || "gemini-3.5-flash-lite") : PROVIDER === "Groq" ? (process.env.GROQ_ASR_MODEL || "whisper-large-v3") : (process.env.OPENAI_ASR_MODEL || "gpt-4o-mini-transcribe");
const API_URL = PROVIDER === "Gemini" ? "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent" : PROVIDER === "Groq" ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions";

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

async function transcribeChunk(bytes, filename, apiKey, provider = PROVIDER, model = MODEL, apiUrl = API_URL) {
  let lastError;
  const prompt = "Transcribe all clearly audible speech in this audio exactly in its original language and writing system. The audio may contain one or more languages. Preserve names, numbers, titles, repeated words, and wording. Do not translate, summarize, explain, infer missing words, or add sound descriptions. Do not silently omit any clearly audible spoken phrase. If a short span is genuinely unintelligible, do not guess its words. Return the transcript with timestamps when the selected response format supports them.";
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      let requestBody;
      let headers;
      if (provider === "Gemini") {
        requestBody = JSON.stringify({ contents: [{ role: "user", parts: [
          { text: prompt }, { inline_data: { mime_type: "audio/wav", data: bytes.toString("base64") } }
        ] }], generationConfig: { temperature: 0, maxOutputTokens: 4096 } });
        headers = { "x-goog-api-key": apiKey, "Content-Type": "application/json" };
      } else {
        const form = new FormData();
        form.set("file", new Blob([bytes], { type: "audio/wav" }), filename);
        form.set("model", model);
        const timestampCapable = provider === "Groq" || /whisper-1/i.test(model);
        form.set("response_format", timestampCapable ? "verbose_json" : "json");
        form.set("prompt", prompt);
        if (timestampCapable) {
          form.append("timestamp_granularities[]", "segment");
          form.append("timestamp_granularities[]", "word");
        }
        if (provider === "Groq" && process.env.GROQ_ASR_LANGUAGE) form.set("language", process.env.GROQ_ASR_LANGUAGE);
        if (provider === "OpenAI" && process.env.OPENAI_ASR_LANGUAGES) {
          const languages = process.env.OPENAI_ASR_LANGUAGES.split(",").map(value => value.trim()).filter(Boolean);
          for (const language of languages) form.append("languages[]", language);
        }
        requestBody = form;
        headers = { Authorization: "Bearer " + apiKey };
      }
      const response = await fetch(apiUrl, { method: "POST", headers, body: requestBody, signal: AbortSignal.timeout(120000) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = payload?.error?.message || payload?.error?.status || "speech transcription request failed.";
        const error = new Error(provider + " ASR (" + response.status + "): " + String(detail).slice(0, 500));
        error.status = response.status;
        if ((response.status === 429 || response.status >= 500) && attempt < 5) {
          lastError = error;
          const waitMs = getProviderRetryDelayMs(response.status, detail, response.headers.get("retry-after"), attempt);
          console.warn("[ASR] Provider rate limit; retrying after", Math.ceil(waitMs / 1000), "seconds.");
          await new Promise(resolve => setTimeout(resolve, waitMs));
          continue;
        }
        throw error;
      }
      const transcript = provider === "Gemini"
        ? (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("\n").trim()
        : payload.text;
      if (typeof transcript !== "string" || !transcript.trim()) throw new Error(provider + " speech transcription response did not contain text.");
      return { text: normalizeSpeech(transcript), segments: Array.isArray(payload?.segments) ? payload.segments : null, words: Array.isArray(payload?.words) ? payload.words : null };
    } catch (error) {
      lastError = error;
      if (attempt < 5 && (!error.status || error.status >= 500 || error.status === 429)) {
        const waitMs = getProviderRetryDelayMs(error.status, error.message || "", "", attempt);
        await new Promise(resolve => setTimeout(resolve, waitMs));
        continue;
      }
      throw error;
    }
  }
  throw lastError || new Error("ASR failed.");
}
export function evaluateTranscriptPayload(payload, startMs, endMs) {
  const timed = Array.isArray(payload?.segments) ? payload.segments : [];
  if (timed.length) {
    const candidates = [];
    for (const segment of timed) {
      const text = normalizeSpeech(segment?.text);
      const start = Number(segment?.start);
      const end = Number(segment?.end);
      if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const evaluated = evaluateOpenAITranscript(text, startMs + Math.round(start * 1000), startMs + Math.round(end * 1000));
      if (evaluated.candidate) candidates.push({ ...evaluated.candidate, timingPrecision: "provider-segment" });
    }
    if (candidates.length) return { candidates, timingPrecision: "provider-segment" };
  }
  const evaluated = evaluateOpenAITranscript(payload?.text, startMs, endMs);
  return {
    candidates: evaluated.candidate ? [{ ...evaluated.candidate, timingPrecision: "chunk-estimate" }] : [],
    timingPrecision: "chunk-estimate",
    reason: evaluated.reason
  };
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

export async function transcribeClearSpeech(videoPath, onProgress = () => {}, options = {}) {
  const wordProvider = process.env.GROQ_API_KEY ? "Groq"
    : (process.env.OPENAI_API_KEY && /whisper-1/i.test(process.env.OPENAI_ASR_MODEL || "") ? "OpenAI" : PROVIDER);
  const selectedProvider = options.preferWordTimestamps ? wordProvider : PROVIDER;
  const selectedModel = selectedProvider === "Groq" ? (process.env.GROQ_ASR_MODEL || "whisper-large-v3")
    : selectedProvider === "OpenAI" ? (process.env.OPENAI_ASR_MODEL || "gpt-4o-mini-transcribe")
    : MODEL;
  const selectedApiUrl = selectedProvider === "Gemini"
    ? "https://generativelanguage.googleapis.com/v1beta/models/" + selectedModel + ":generateContent"
    : selectedProvider === "Groq" ? "https://api.groq.com/openai/v1/audio/transcriptions"
    : "https://api.openai.com/v1/audio/transcriptions";
  const apiKey = selectedProvider === "Gemini" ? process.env.GEMINI_API_KEY : selectedProvider === "Groq" ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set GEMINI_API_KEY (preferred), GROQ_API_KEY, or OPENAI_API_KEY to enable speech transcription.");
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
    const wordTimestamps = [];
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
      const transcript = await transcribeChunk(bytes, filename, apiKey, selectedProvider, selectedModel, selectedApiUrl);
      if (Array.isArray(transcript.words)) {
        for (const word of transcript.words) {
          const wordText = normalizeSpeech(word?.word || word?.text);
          const wordStart = Number(word?.start);
          const wordEnd = Number(word?.end);
          if (!wordText || !Number.isFinite(wordStart) || !Number.isFinite(wordEnd) || wordEnd <= wordStart) continue;
          wordTimestamps.push({ text: wordText, startMs: startMs + Math.round(wordStart * 1000), endMs: startMs + Math.round(wordEnd * 1000) });
        }
      }
      const evaluated = evaluateTranscriptPayload(transcript, startMs, endMs);
      if (!evaluated.candidates.length) {
        if (evaluated.reason === "non-speech") rejectedNonSpeech += 1;
        continue;
      }
      segments.push(...evaluated.candidates);
      console.info("[ASR] ASR chunk", index + 1, "/", files.length, "transcribed with", evaluated.timingPrecision, "timing; manual verification required.");
    }
    onProgress({ stage: "completed", progress: 100, completedClips: files.length, totalClips: files.length });
    return {
      engine: selectedProvider === "Gemini" ? "Google Gemini Audio Transcription" : "Groq Whisper / OpenAI Transcription",
      model: selectedModel,
      languageMode: selectedProvider === "Groq" ? (process.env.GROQ_ASR_LANGUAGE || "automatic") : (process.env.OPENAI_ASR_LANGUAGES || "automatic"),
      chunkSeconds: CHUNK_SECONDS,
      reviewRequired: segments.length > 0,
      segments,
      wordTimestamps,
      timingPrecision: wordTimestamps.length ? "provider-word" : segments.some(item => item.timingPrecision === "provider-segment") ? "provider-segment" : "chunk-estimate",
      candidateSegments: segments.length,
      acceptedSegments: 0,
      reviewSegments: segments.length,
      rawSegmentCount: files.length,
      extractedAudioBytes: totalAudioBytes,
      rejectedOrUnscoredSegments: rejectedNonSpeech,
      rejectedNonSpeech,
      note: "Provider segment timestamps are used when available; other providers return approximate chunk-level timing. No token confidence is claimed. Every candidate is marked needs-review and must be checked against the original audio before it can be used as verified original script."
    };
  } catch (error) {
    console.error("[ASR] speech transcription failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
