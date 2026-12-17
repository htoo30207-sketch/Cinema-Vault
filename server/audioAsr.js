import { spawn } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MIN_AVERAGE_TOKEN_PROBABILITY = 0.55;
const MIN_SINGLE_TOKEN_PROBABILITY = 0.25;

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: options.env ? { ...process.env, ...options.env } : process.env
    });
    let stdout = "";
    let stderr = "";
    const appendTail = (current, chunk, maxBytes = 64 * 1024) => (current + chunk.toString()).slice(-maxBytes);
    let timedOut = false;
    const timeoutMs = Math.max(30000, Number(process.env.ASR_COMMAND_TIMEOUT_MS) || 600000);
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutMs);
    let killTimer;
    const cleanup = () => { clearTimeout(timeout); clearTimeout(killTimer); };
    const reportProgress = chunk => {
      const matches = [...chunk.toString().matchAll(/progress\s*=\s*(\d{1,3})%/gi)];
      if (matches.length && typeof options.onProgress === "function") options.onProgress(Math.max(0, Math.min(99, Number(matches[matches.length - 1][1]))));
    };
    child.stdout.on("data", chunk => { stdout = appendTail(stdout, chunk); reportProgress(chunk); });
    child.stderr.on("data", chunk => { stderr = appendTail(stderr, chunk, 16 * 1024); reportProgress(chunk); });
    child.on("error", error => { cleanup(); reject(error); });
    child.on("close", (code, signal) => {
      cleanup();
      if (code === 0) return resolve(stdout.trim());
      const details = stderr.slice(-3000).trim();
      const exitReason = timedOut
        ? "timed out after " + Math.round(timeoutMs / 1000) + " seconds"
        : signal ? "terminated by signal " + signal : "exited with code " + code;
      reject(new Error([command + " " + exitReason, details].filter(Boolean).join("\n")));
    });
  });
}

function timestampMs(value) {
  const match = String(value || "").match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return null;
  return ((Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000) + Number(match[4].padEnd(3, "0").slice(0, 3));
}

function normalizeSpeech(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeRepeatedHallucination(value) {
  const text = normalizeSpeech(value).toLowerCase();
  if (!text) return true;
  if (/(.)\1{5,}/u.test(text)) return true;
  const words = text.split(/\s+/u).filter(Boolean);
  if (words.length >= 6 && new Set(words).size <= 2) return true;
  return false;
}

function isNonSpeechAnnotation(value) {
  const text = normalizeSpeech(value)
    .toLowerCase()
    .replace(/^\[+|\]+$/gu, "")
    .replace(/[.!?,:;]+$/gu, "")
    .trim();
  return /^(?:music(?: playing| continues| only| in background)?|background music|instrumental music|instrumental|soundtrack|music and singing|singing with music|applause|clapping|laughter|laughing|crowd noise|silence|inaudible|unintelligible|unintelligible speech|no speech|foreign language|speaking(?: in)?(?: a)? foreign language)$/u.test(text);
}

export function evaluateWhisperSegment(segment) {
  const text = normalizeSpeech(segment?.text);
  if (!text) return { candidate: null, reason: "empty" };
  if (isNonSpeechAnnotation(text)) return { candidate: null, reason: "non-speech" };
  if (looksLikeRepeatedHallucination(text)) return { candidate: null, reason: "suspicious-repetition" };

  const startMs = timestampMs(segment?.timestamps?.from);
  const endMs = timestampMs(segment?.timestamps?.to);
  if (startMs === null || endMs === null || endMs <= startMs) {
    return { candidate: null, reason: "invalid-timing" };
  }

  const tokens = Array.isArray(segment?.tokens) ? segment.tokens : [];
  const probabilities = tokens.map(token => Number(token?.p));
  const hasValidScores = probabilities.length > 0
    && probabilities.every(value => Number.isFinite(value) && value >= 0 && value <= 1);
  const confidence = hasValidScores
    ? probabilities.reduce((sum, value) => sum + value, 0) / probabilities.length
    : null;
  const minimum = hasValidScores ? Math.min(...probabilities) : null;
  const needsReview = confidence === null
    || confidence < MIN_AVERAGE_TOKEN_PROBABILITY
    || minimum < MIN_SINGLE_TOKEN_PROBABILITY;

  return {
    candidate: {
      text,
      startMs,
      endMs,
      confidence: confidence === null ? null : Math.round(confidence * 100),
      verification: needsReview ? "needs-review" : "token-confidence-screened"
    },
    reason: needsReview ? (confidence === null ? "unscored-review" : "low-confidence-review") : null
  };
}

export async function transcribeClearSpeech(videoPath, onProgress = () => {}) {
  const workId = randomUUID();
  const wavPath = path.join("/tmp", workId + ".wav");
  const jsonPrefix = path.join("/tmp", workId);
  const jsonPath = jsonPrefix + ".json";
  const modelPath = process.env.WHISPER_MODEL || "/opt/whisper.cpp/models/ggml-tiny-q4_0.bin";
  const whisperBin = process.env.WHISPER_BIN || "/opt/whisper.cpp/build/bin/whisper-cli";
  try {
    console.info("[ASR] Starting audio extraction:", path.basename(videoPath));
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", videoPath, "-vn", "-af", "highpass=f=70,lowpass=f=7600,loudnorm=I=-18:TP=-2:LRA=11", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavPath]);
    onProgress({ stage: "transcribing", progress: 5 });
    console.info("[ASR] Audio extracted; starting Whisper transcription.");
    const whisperStartedAt = Date.now();
    await run(whisperBin, ["-m", modelPath, "-f", wavPath, "-ojf", "-of", jsonPrefix, "-l", "auto", "-pp", "-t", "1", "-bs", "3", "-bo", "3"], {
      env: { WHISPER_COMMON_MINIAUDIO_SKIP: "1" },
      onProgress: value => onProgress({ stage: "transcribing", progress: Math.max(5, Math.min(99, 5 + Math.round(value * 0.94))) })
    });
    console.info("[ASR] Whisper finished in", Math.round((Date.now() - whisperStartedAt) / 1000), "seconds; validating confidence and timestamps.");
    onProgress({ stage: "validating", progress: 99 });
    const parsed = JSON.parse(await readFile(jsonPath, "utf8"));
    let rawSegments = Array.isArray(parsed.transcription) ? parsed.transcription : [];
    let fallbackUsed = false;
    // If the default silence detector suppresses every segment, retry once
    // with a relaxed gate. These fallback results are review-only, never
    // auto-verified, so possible music hallucinations cannot silently pass.
    if (rawSegments.length === 0) {
      fallbackUsed = true;
      const fallbackPrefix = jsonPrefix + "-review";
      const fallbackJsonPath = fallbackPrefix + ".json";
      console.warn("[ASR] Zero segments from default pass; retrying with relaxed no-speech threshold (review-only).");
      await run(whisperBin, [
        "-m", modelPath, "-f", wavPath, "-ojf", "-of", fallbackPrefix,
        "-l", "auto", "-pp", "-t", "1", "-bs", "3", "-bo", "3", "--no-speech-thold", "0.35"
      ], {
        env: { WHISPER_COMMON_MINIAUDIO_SKIP: "1" },
        onProgress: value => onProgress({ stage: "retrying-quiet-speech", progress: Math.max(5, Math.min(99, 5 + Math.round(value * 0.94))) })
      });
      const fallbackParsed = JSON.parse(await readFile(fallbackJsonPath, "utf8"));
      const fallbackSegments = Array.isArray(fallbackParsed.transcription) ? fallbackParsed.transcription : [];
      if (fallbackSegments.length) {
        rawSegments = fallbackSegments.map(segment => ({
          ...segment,
          tokens: Array.isArray(segment.tokens) ? segment.tokens.map(token => ({ ...token, p: 0 })) : []
        }));
      }
      console.info("[ASR] Relaxed silence-gate retry raw segments:", fallbackSegments.length);
    }
    const segments = [];
    let rejectedLowConfidence = 0;
    let rejectedInvalidTiming = 0;
    let rejectedSuspicious = 0;
    let rejectedNonSpeech = 0;
    let unscoredSegments = 0;

    for (const rawSegment of rawSegments) {
      const evaluated = evaluateWhisperSegment(rawSegment);
      if (!evaluated.candidate) {
        if (evaluated.reason === "non-speech") rejectedNonSpeech += 1;
        else if (evaluated.reason === "invalid-timing") rejectedInvalidTiming += 1;
        else if (evaluated.reason === "suspicious-repetition") rejectedSuspicious += 1;
        continue;
      }
      const candidate = evaluated.candidate;
      if (evaluated.reason === "low-confidence-review" || evaluated.reason === "unscored-review") {
        rejectedLowConfidence += 1;
        if (candidate.confidence === null) unscoredSegments += 1;
      }
      const previous = segments[segments.length - 1];
      if (previous && previous.text === candidate.text && candidate.startMs - previous.endMs <= 1500) {
        previous.endMs = candidate.endMs;
        if (previous.confidence !== null && candidate.confidence !== null) {
          previous.confidence = Math.min(previous.confidence, candidate.confidence);
        } else {
          previous.confidence = null;
        }
        if (previous.verification === "needs-review" || candidate.verification === "needs-review") {
          previous.verification = "needs-review";
        }
        continue;
      }
      segments.push(candidate);
    }
    onProgress({ stage: "completed", progress: 100 });
    return {
      engine: "whisper.cpp tiny multilingual",
      languageMode: "automatic multilingual detection",
      fallbackUsed,
      confidenceThreshold: Math.round(MIN_AVERAGE_TOKEN_PROBABILITY * 100),
      minimumTokenProbability: MIN_SINGLE_TOKEN_PROBABILITY,
      reviewRequired: segments.some(segment => segment.verification === "needs-review"),
      segments,
      candidateSegments: segments.length,
      acceptedSegments: segments.filter(segment => segment.verification === "token-confidence-screened").length,
      reviewSegments: segments.filter(segment => segment.verification === "needs-review").length,
      rawSegmentCount: rawSegments.length,
      rejectedOrUnscoredSegments: rawSegments.length - segments.length,
      rejectedLowConfidence,
      unscoredSegments,
      rejectedInvalidTiming,
      rejectedSuspicious,
      rejectedNonSpeech,
      diagnostics: rawSegments.slice(0, 40).map(segment => {
        const evaluated = evaluateWhisperSegment(segment);
        const probabilities = Array.isArray(segment.tokens) ? segment.tokens.map(token => Number(token?.p)).filter(value => Number.isFinite(value) && value >= 0 && value <= 1) : [];
        const averageTokenProbability = probabilities.length
          ? Math.round(probabilities.reduce((sum, value) => sum + value, 0) / probabilities.length * 100)
          : null;
        return {
          text: normalizeSpeech(segment.text).slice(0, 180),
          from: segment.timestamps?.from ?? null,
          to: segment.timestamps?.to ?? null,
          averageTokenProbability,
          decision: evaluated.reason || "candidate"
        };
      }),
      note: "Low-confidence or unscored speech candidates are retained with needs-review status instead of being silently discarded. Only non-speech annotations, invalid timestamps, empty text, and suspicious repetition are excluded. Verify every candidate against the original audio before using it."
    };
  } catch (error) {
    console.error("[ASR] Transcription failed:", error.message || error);
    throw error;
  } finally {
    await Promise.all([wavPath, jsonPath, jsonPrefix + "-review.json"].map(file => unlink(file).catch(() => {})));
  }
}
