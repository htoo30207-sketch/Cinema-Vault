import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { getProviderRetryDelayMs } from "./providerRetry.js";

const PROVIDER = process.env.GEMINI_API_KEY ? "Gemini" : process.env.GROQ_API_KEY ? "Groq" : "OpenAI";
const MODEL = PROVIDER === "Gemini" ? (process.env.GEMINI_OCR_MODEL || "gemini-3.5-flash-lite") : PROVIDER === "Groq" ? (process.env.GROQ_OCR_MODEL || "qwen/qwen3.8-27b") : (process.env.OPENAI_OCR_MODEL || "gpt-4o");
const API_URL = PROVIDER === "Gemini" ? "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent" : PROVIDER === "Groq" ? "https://api.groq.com/openai/v1/chat/completions" : "https://api.openai.com/v1/responses";
const MAX_FRAMES = 1200;
const FRAMES_PER_REQUEST = PROVIDER === "Groq" ? 1 : 4;
// Groq's free vision tier has a low input-token-per-minute ceiling. A single
// 1024px frame can consume roughly 2k tokens, so pace requests to stay below
// the common 7k TPM limit instead of exhausting all retries in a burst.
const GROQ_REQUEST_INTERVAL_MS = Math.max(10000, Number(process.env.GROQ_OCR_MIN_INTERVAL_MS) || 19000);
let lastGroqRequestAt = 0;
async function waitForGroqRequestSlot() {
  if (PROVIDER !== "Groq") return;
  const waitMs = Math.max(0, GROQ_REQUEST_INTERVAL_MS - (Date.now() - lastGroqRequestAt));
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
  lastGroqRequestAt = Date.now();
}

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

function normalizeCue(value) {
  return String(value || "").normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/gu, " ").trim();
}

function runCapture(command, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let killTimer;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
    }, timeoutMs);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(killTimer);
      if (error) reject(error);
      else resolve(value);
    };
    child.stdout.on("data", chunk => { stdout = (stdout + chunk.toString()).slice(-10000); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-3000); });
    child.on("error", error => finish(error));
    child.on("close", code => {
      if (timedOut) finish(new Error(command + " timed out."));
      else if (code === 0) finish(null, stdout);
      else finish(new Error(stderr || command + " exited with code " + code));
    });
  });
}

async function recognizeFramesLocally(frames) {
  const args = ["server/rapidOcrWorker.py", ...frames.map(frame => frame.path)];
  const raw = await runCapture("python3", args, Math.max(30000, frames.length * 5000));
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length !== frames.length) throw new Error("RapidOCR returned an invalid frame result.");
  return {
    texts: parsed.map(item => normalizeCue(item?.text)),
    confidences: parsed.map(item => Number.isFinite(item?.confidence) ? item.confidence : null),
    engine: "RapidOCR"
  };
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
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1));
    }
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

export function isHighConfidenceSingleFrameCue(observation) {
  return observation?.engine === "RapidOCR" &&
    typeof observation.text === "string" &&
    observation.text.length >= 2 &&
    Number.isFinite(observation.confidence) &&
    observation.confidence >= 0.97;
}

export function deduplicateConfirmedCues(confirmed, intervalSeconds = 1) {
  const deduplicated = [];
  for (const cue of confirmed) {
    const previous = deduplicated[deduplicated.length - 1];
    const gapSeconds = previous ? cue.timestampSeconds - previous.lastSeenSeconds : Infinity;
    if (previous && gapSeconds <= intervalSeconds * 3 && cueSimilarity(previous.text, cue.text) >= 0.92) {
      previous.lastSeenSeconds = Math.max(previous.lastSeenSeconds, cue.lastSeenSeconds);
      previous.confirmations += cue.confirmations;
      if (Number.isFinite(cue.confidence) && (!Number.isFinite(previous.confidence) || cue.confidence > previous.confidence)) {
        previous.text = cue.text;
        previous.confidence = cue.confidence;
      }
    } else {
      deduplicated.push({ ...cue });
    }
  }
  return deduplicated;
}

function responseText(payload) {
  return (payload.output || []).flatMap(item => Array.isArray(item.content) ? item.content : [])
    .filter(item => item.type === "output_text" && typeof item.text === "string")
    .map(item => item.text).join("").trim();
}

async function recognizeFrames(frames, apiKey) {
  const instruction = 'Read only clearly visible subtitle text from each numbered video frame. Copy original characters exactly. Do not translate, infer, repair, paraphrase, or describe images. If absent, blurred, cut off, or uncertain, return empty text. Return JSON only as {"frames":[{"id":1,"text":"..."}]}.';
  const content = PROVIDER === "Gemini" ? [{ text: instruction }] : [{ type: PROVIDER === "Groq" ? "text" : "input_text", text: instruction }];
  for (const frame of frames) {
    const bytes = await readFile(frame.path);
    if (PROVIDER === "Gemini") content.push({ text: "Frame id " + frame.id + ", video timestamp " + frame.timestampSeconds + " seconds:" });
    else content.push({ type: PROVIDER === "Groq" ? "text" : "input_text", text: "Frame id " + frame.id + ", video timestamp " + frame.timestampSeconds + " seconds:" });
    const dataUrl = "data:image/jpeg;base64," + bytes.toString("base64");
    content.push(PROVIDER === "Gemini" ? { inline_data: { mime_type: "image/jpeg", data: bytes.toString("base64") } } : PROVIDER === "Groq" ? { type: "image_url", image_url: { url: dataUrl } } : { type: "input_image", image_url: dataUrl, detail: "original" });
  }
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const schema = { type: "object", properties: { frames: { type: "array", items: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] } } }, required: ["frames"] };
      const body = PROVIDER === "Gemini" ? { contents: [{ role: "user", parts: content }], generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: schema, maxOutputTokens: 3000 } } : PROVIDER === "Groq" ? { model: MODEL, messages: [{ role: "user", content }], temperature: 0, max_completion_tokens: 3000, response_format: { type: "json_object" } } : { model: MODEL, input: [{ role: "user", content }], text: { format: { type: "json_schema", name: "frame_subtitle_ocr", strict: true, schema: { type: "object", additionalProperties: false, properties: { frames: { type: "array", items: { type: "object", additionalProperties: false, properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] } } }, required: ["frames"] } } }, max_output_tokens: 3000 };
      await waitForGroqRequestSlot();
      const response = await fetch(API_URL, { method: "POST", headers: { ...(PROVIDER === "Gemini" ? { "x-goog-api-key": apiKey } : { Authorization: "Bearer " + apiKey }), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = payload?.error?.message || "Vision request failed.";
        const error = new Error(PROVIDER + " OCR (" + response.status + "): " + String(detail).slice(0, 500));
        error.status = response.status;
        if (response.status === 429 && PROVIDER === "Groq") {
          // RapidOCR is the primary engine; do not burn repeated remote retries
          // if its optional vision fallback reaches the Groq quota.
          error.noRetry = true;
        }
        if ((response.status === 429 || response.status >= 500) && attempt < 5) {
          lastError = error;
          const waitMs = getProviderRetryDelayMs(response.status, detail, response.headers.get("retry-after"), attempt);
          console.warn("[OCR] Provider rate limit; retrying after", Math.ceil(waitMs / 1000), "seconds.");
          await new Promise(resolve => setTimeout(resolve, waitMs));
          continue;
        }
        throw error;
      }
      const raw = PROVIDER === "Gemini" ? (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("") : PROVIDER === "Groq" ? payload?.choices?.[0]?.message?.content : responseText(payload);
      if (typeof raw !== "string" || !raw.trim()) throw new Error(PROVIDER + " OCR returned an empty response.");
      const parsed = JSON.parse(raw.replace(/^\\uFEFF/u, "").replace(/^\x60\x60\x60(?:json)?\s*/iu, "").replace(/\s*\x60\x60\x60$/u, ""));
      if (!Array.isArray(parsed.frames)) throw new Error(PROVIDER + " OCR did not return a frames array.");
      if (PROVIDER === "Groq" && frames.length === 1 && parsed.frames.length !== 1) {
        const match = parsed.frames.find(item => item && item.id === frames[0].id);
        const candidate = match || (parsed.frames.length === 1 ? parsed.frames[0] : null);
        return { texts: [candidate && typeof candidate.text === "string" ? normalizeCue(candidate.text) : ""], engine: "Vision OCR" };
      }
      if (parsed.frames.length !== frames.length) throw new Error(PROVIDER + " OCR frame count did not match the request.");
      const byId = new Map();
      for (const item of parsed.frames) {
        if (!Number.isSafeInteger(item.id) || typeof item.text !== "string" || byId.has(item.id)) throw new Error(PROVIDER + " OCR returned invalid frame data.");
        byId.set(item.id, normalizeCue(item.text));
      }
      return { texts: frames.map(frame => byId.get(frame.id) || ""), engine: "Vision OCR" };
    } catch (error) {
      lastError = error;
      if (attempt < 5 && !error.noRetry && (!error.status || error.status >= 500 || error.status === 429)) {
        const waitMs = getProviderRetryDelayMs(error.status, error.message || "", "", attempt);
        await new Promise(resolve => setTimeout(resolve, waitMs));
        continue;
      }
      throw error;
    }
  }
  throw lastError || new Error(PROVIDER + " OCR failed.");
}
export async function extractClearSubtitleText(videoPath, intervalSeconds = 1, onProgress = () => {}) {
  const apiKey = PROVIDER === "Gemini" ? process.env.GEMINI_API_KEY : PROVIDER === "Groq" ? process.env.GROQ_API_KEY : process.env.OPENAI_API_KEY;
  const startedAt = Date.now();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-" + PROVIDER.toLowerCase() + "-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vf", "crop=iw:ih*0.5:0:ih*0.5,scale=w='min(1024,iw)':h=-2:flags=lanczos,format=gray,eq=contrast=1.12:brightness=0.01,fps=1/" + intervalSeconds,
      "-frames:v", String(MAX_FRAMES), "-q:v", "2", pattern
    ], 240000);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    if (!files.length) throw new Error("No video frames could be extracted for OCR.");
    const observations = [];
    let usedVisionFrames = false;
    let usedTesseractFrames = false;
    let usedRapidOcrFrames = false;
    console.info("[OCR] Processing", files.length, "frames at", intervalSeconds, "second intervals.");
    for (let offset = 0; offset < files.length;) {
      // RapidOCR is installed in the production image and is much faster than
      // making one paid/rate-limited vision request per sampled frame.
      const batchSize = 120; // Load RapidOCR once per larger batch to reduce model-startup overhead.
      const batchFiles = files.slice(offset, offset + batchSize);
      const frames = batchFiles.map((name, localIndex) => ({
        id: offset + localIndex + 1,
        timestampSeconds: (offset + localIndex) * intervalSeconds,
        path: path.join(tempDir, name)
      }));
      let recognized;
      try {
        recognized = await recognizeFramesLocally(frames);
      } catch (localError) {
        if (!apiKey) {
          throw new Error("RapidOCR local engine is unavailable and no Vision OCR API key is configured: " + (localError.message || localError));
        }
        console.warn("[OCR] RapidOCR unavailable; falling back to Vision OCR:", localError.message || localError);
        const remoteTexts = [];
        for (let remoteOffset = 0; remoteOffset < frames.length; remoteOffset += FRAMES_PER_REQUEST) {
          const remoteBatch = frames.slice(remoteOffset, remoteOffset + FRAMES_PER_REQUEST);
          const remoteResult = await recognizeFrames(remoteBatch, apiKey);
          remoteTexts.push(...remoteResult.texts);
        }
        recognized = { texts: remoteTexts, engine: "Vision OCR" };
      }
      if (recognized.engine === "RapidOCR") usedRapidOcrFrames = true;
      else usedVisionFrames = true;
      for (let index = 0; index < frames.length; index += 1) {
        const text = recognized.texts[index];
        const confidence = recognized.confidences?.[index] ?? null;
        if (text.length > 0 && (recognized.engine !== "RapidOCR" || (Number.isFinite(confidence) && confidence >= 0.9))) observations.push({
          text,
          timestampSeconds: frames[index].timestampSeconds,
          frameIndex: frames[index].id,
          engine: recognized.engine,
          confidence
        });
      }
      offset += batchFiles.length;
      onProgress({
        stage: "recognizing",
        progress: Math.min(99, 5 + Math.floor((offset / files.length) * 94)),
        processedFrames: offset,
        totalFrames: files.length
      });
    }

    // Only keep a subtitle after it is read in at least two adjacent sampled frames.
    const confirmed = [];
    let pending = null;
    for (const observation of observations) {
      if (pending && observation.frameIndex === pending.lastFrameIndex + 1 &&
          cueSimilarity(pending.text, observation.text) >= 0.82) {
        pending.confirmations += 1;
        pending.lastFrameIndex = observation.frameIndex;
        pending.lastSeenSeconds = observation.timestampSeconds;
        if (pending.confirmations === 2) {
          confirmed.push({
            text: pending.text,
            timestampSeconds: pending.timestampSeconds,
            lastSeenSeconds: pending.lastSeenSeconds,
            confidence: Number.isFinite(pending.confidence) && Number.isFinite(observation.confidence)
              ? Math.min(pending.confidence, observation.confidence)
              : Number.isFinite(pending.confidence) ? pending.confidence : observation.confidence,
            confirmations: pending.confirmations,
            verification: pending.engine === observation.engine
              ? (pending.engine === "RapidOCR" ? "rapidocr-confirmed-consecutive-frames" : pending.engine === "Tesseract OCR" ? "tesseract-confirmed-consecutive-frames" : "vision-confirmed-consecutive-frames")
              : "hybrid-confirmed-consecutive-frames"
          });
        } else if (pending.confirmations > 2) {
          const last = confirmed[confirmed.length - 1];
          if (last && last.text === pending.text) {
            last.lastSeenSeconds = pending.lastSeenSeconds;
            last.confirmations = pending.confirmations;
          }
        }
      } else {
        if (pending && pending.confirmations === 1 && isHighConfidenceSingleFrameCue(pending)) {
          confirmed.push({
            text: pending.text,
            timestampSeconds: pending.timestampSeconds,
            lastSeenSeconds: pending.lastSeenSeconds,
            confidence: pending.confidence,
            confirmations: 1,
            verification: "rapidocr-high-confidence-single-frame"
          });
        }
        pending = {
          text: observation.text,
          timestampSeconds: observation.timestampSeconds,
          lastSeenSeconds: observation.timestampSeconds,
          firstFrameIndex: observation.frameIndex,
          lastFrameIndex: observation.frameIndex,
          confirmations: 1,
          engine: observation.engine,
          confidence: observation.confidence
        };
      }
    }
    if (pending && pending.confirmations === 1 && isHighConfidenceSingleFrameCue(pending)) {
      confirmed.push({
        text: pending.text,
        timestampSeconds: pending.timestampSeconds,
        lastSeenSeconds: pending.lastSeenSeconds,
        confidence: pending.confidence,
        confirmations: 1,
        verification: "rapidocr-high-confidence-single-frame"
      });
    }
    // Merge only near-identical observations inside a short sampling window.
    const deduplicated = deduplicateConfirmedCues(confirmed, intervalSeconds);
    onProgress({ stage: "completed", progress: 100, processedFrames: files.length, totalFrames: files.length });
    return {
      engine: (usedVisionFrames && (usedTesseractFrames || usedRapidOcrFrames)) || (usedTesseractFrames && usedRapidOcrFrames)
        ? "Hybrid OCR"
        : usedRapidOcrFrames ? "RapidOCR" : usedTesseractFrames ? "Tesseract OCR" : "Vision OCR",
      model: usedRapidOcrFrames
        ? (usedVisionFrames || usedTesseractFrames ? MODEL + " + PP-OCRv6-small" : "PP-OCRv6-small")
        : usedTesseractFrames ? (usedVisionFrames ? MODEL + " + tesseract-chi_sim" : "tesseract-chi_sim") : MODEL,
      cues: deduplicated,
      sampledFrames: files.length,
      intervalSeconds,
      minimumConfirmations: 2,
      reviewRequired: true,
      elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
      note: "RapidOCR is the primary local Chinese subtitle engine. Detections with confidence at least 0.97 may be retained from one clear frame; lower-confidence detections require two adjacent-frame confirmations. Low-confidence, blurred, or unreadable text is excluded. Vision OCR is used only when the local engine is unavailable. Near-identical duplicate observations within three sampling intervals are merged; later reappearances are retained. Manually review extracted original text before using it."
    };
  } catch (error) {
    console.error("[" + PROVIDER + " OCR] Subtitle extraction failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
