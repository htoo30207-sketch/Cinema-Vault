import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { getProviderRetryDelayMs } from "./providerRetry.js";

const GEMINI_MODELS = (process.env.GEMINI_OCR_MODELS || process.env.GEMINI_OCR_MODEL || "gemini-3.8-flash,gemini-3.7-flash,gemini-3.6-flash")
  .split(",").map(value => value.trim()).filter(Boolean);
const PROVIDERS = [
  ...(process.env.GEMINI_API_KEY ? GEMINI_MODELS.map(model => ({ name: "Google Gemini", model, apiKey: process.env.GEMINI_API_KEY, kind: "gemini" })) : []),
  ...(process.env.GROQ_API_KEY ? [{ name: "Groq", model: process.env.GROQ_OCR_MODEL || "qwen/qwen3.8-27b", apiKey: process.env.GROQ_API_KEY, kind: "groq" }] : []),
  ...(process.env.OPENAI_API_KEY && ((!process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) || process.env.OCR_ALLOW_PAID_FALLBACK === "true") ? [{ name: "OpenAI", model: process.env.OPENAI_OCR_MODEL || "gpt-4o", apiKey: process.env.OPENAI_API_KEY, kind: "openai" }] : [])
];
const MAX_FRAMES = 600;
const FRAMES_PER_REQUEST = 1;
// Groq's free vision tier has a low input-token-per-minute ceiling. A single
// 1024px frame can consume roughly 2k tokens, so pace requests to stay below
// the common 7k TPM limit instead of exhausting all retries in a burst.
const GROQ_REQUEST_INTERVAL_MS = Math.max(10000, Number(process.env.GROQ_OCR_MIN_INTERVAL_MS) || 22000);
let lastGroqRequestAt = 0;
const quotaExhaustedProviders = new Set();
const providerCooldownUntil = new Map();
async function waitForGroqRequestSlot(provider) {
  if (provider.kind !== "groq") return;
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
  return String(value || "").normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/gu, " ").trim();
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

function responseText(payload) {
  return (payload.output || []).flatMap(item => Array.isArray(item.content) ? item.content : [])
    .filter(item => item.type === "output_text" && typeof item.text === "string")
    .map(item => item.text).join("").trim();
}

function parseFrameResponse(raw, frames, provider) {
  if (typeof raw !== "string" || !raw.trim()) throw new Error(provider.name + " OCR returned an empty response.");
  const parsed = JSON.parse(raw.replace(/^\uFEFF/u, "").replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, ""));
  if (!Array.isArray(parsed.frames)) throw new Error(provider.name + " OCR did not return a frames array.");
  if (parsed.frames.length !== frames.length) throw new Error(provider.name + " OCR frame count did not match the request.");
  const byId = new Map();
  for (const item of parsed.frames) {
    if (!Number.isSafeInteger(item.id) || typeof item.text !== "string" || byId.has(item.id)) {
      throw new Error(provider.name + " OCR returned invalid frame data.");
    }
    byId.set(item.id, normalizeCue(item.text));
  }
  return frames.map(frame => byId.get(frame.id) || "");
}

async function recognizeWithProvider(frames, provider) {
  const prompt = 'Read only clearly visible subtitle text from each numbered video frame. Copy original characters exactly. Do not translate, infer, repair, paraphrase, or describe images. If absent, blurred, cut off, or uncertain, return empty text. Return JSON only as {"frames":[{"id":1,"text":"..."}]}.';
  const parts = [];
  for (const frame of frames) {
    const bytes = await readFile(frame.path);
    parts.push({ frame, base64: bytes.toString("base64") });
  }
  let url;
  let body;
  let headers = { "Content-Type": "application/json" };
  if (provider.kind === "groq") {
    url = "https://api.groq.com/openai/v1/chat/completions";
    headers.Authorization = "Bearer " + provider.apiKey;
    const content = [{ type: "text", text: prompt }];
    for (const item of parts) {
      content.push({ type: "text", text: "Frame id " + item.frame.id + ", video timestamp " + item.frame.timestampSeconds + " seconds:" });
      content.push({ type: "image_url", image_url: { url: "data:image/jpeg;base64," + item.base64 } });
    }
    body = { model: provider.model, messages: [{ role: "user", content }], temperature: 0, max_completion_tokens: 3000, response_format: { type: "json_object" } };
  } else if (provider.kind === "gemini") {
    url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(provider.model) + ":generateContent?key=" + encodeURIComponent(provider.apiKey);
    const geminiParts = [{ text: prompt }];
    for (const item of parts) {
      geminiParts.push({ text: "Frame id " + item.frame.id + ", video timestamp " + item.frame.timestampSeconds + " seconds:" });
      geminiParts.push({ inlineData: { mimeType: "image/jpeg", data: item.base64 } });
    }
    body = {
      contents: [{ role: "user", parts: geminiParts }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 3000 }
    };
  } else {
    url = "https://api.openai.com/v1/responses";
    headers.Authorization = "Bearer " + provider.apiKey;
    const content = [{ type: "input_text", text: prompt }];
    for (const item of parts) {
      content.push({ type: "input_text", text: "Frame id " + item.frame.id + ", video timestamp " + item.frame.timestampSeconds + " seconds:" });
      content.push({ type: "input_image", image_url: "data:image/jpeg;base64," + item.base64, detail: "original" });
    }
    body = {
      model: provider.model,
      input: [{ role: "user", content }],
      text: { format: { type: "json_schema", name: "frame_subtitle_ocr", strict: true, schema: {
        type: "object", additionalProperties: false,
        properties: { frames: { type: "array", items: { type: "object", additionalProperties: false, properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] } } },
        required: ["frames"]
      } } },
      max_output_tokens: 3000
    };
  }

  await waitForGroqRequestSlot(provider);
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.message || "Vision request failed.";
    const error = new Error(provider.name + " OCR (" + response.status + "): " + String(detail).slice(0, 500));
    error.status = response.status;
    throw error;
  }
  let raw = "";
  if (provider.kind === "groq") raw = payload?.choices?.[0]?.message?.content || "";
  else if (provider.kind === "gemini") raw = (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
  else raw = responseText(payload);
  return parseFrameResponse(raw, frames, provider);
}

async function recognizeFramesWithFallback(frames) {
  if (!PROVIDERS.length) throw new Error("Set GROQ_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY to enable subtitle OCR.");
  let lastError;
  for (const provider of PROVIDERS) {
    const providerKey = provider.kind + ":" + provider.model;
    if (quotaExhaustedProviders.has(providerKey)) {
      console.warn("[OCR] Skipping quota-exhausted provider for the rest of this process:", provider.name, provider.model);
      continue;
    }
    if ((providerCooldownUntil.get(providerKey) || 0) > Date.now()) {
      console.warn("[OCR] Skipping provider during its rate-limit cooldown:", provider.name, provider.model);
      continue;
    }
    // A quota/rate-limit response is not retried against the exhausted provider:
    // immediately move to the next configured provider to avoid long OCR stalls.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const texts = await recognizeWithProvider(frames, provider);
        console.info("[OCR] Provider succeeded:", provider.name, "model:", provider.model);
        return { texts, provider: provider.name, model: provider.model };
      } catch (error) {
        lastError = error;
        if (error.status === 429) {
          if (/quota exceeded|per day|daily.{0,20}limit/iu.test(error.message || "")) quotaExhaustedProviders.add(providerKey);
          else providerCooldownUntil.set(providerKey, Date.now() + 60000);
        }
        const retryable = error.status === 429 || error.status >= 500 || error.status === 408 || !error.status;
        console.warn("[OCR] Provider failed:", provider.name, error.message || error);
        if (error.status === 429 || !retryable || attempt === 2) break;
        const waitMs = getProviderRetryDelayMs(error.status, error.message || "", "", attempt);
        await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 10000)));
      }
    }
    if (PROVIDERS.indexOf(provider) < PROVIDERS.length - 1) {
      console.warn("[OCR] Switching to fallback provider after", provider.name, "failure.");
    }
  }
  throw lastError || new Error("All configured OCR providers failed.");
}

export async function extractClearSubtitleText(videoPath, intervalSeconds = 1, onProgress = () => {}, resumeState = {}) {
  if (!PROVIDERS.length) throw new Error("Set GROQ_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY to enable subtitle OCR.");
  const startedAt = Date.now();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vf", "crop=iw:ih*0.5:0:ih*0.5,scale=w='min(1024,iw)':h=-2:flags=lanczos,format=gray,eq=contrast=1.12:brightness=0.01,fps=1/" + intervalSeconds,
      "-frames:v", String(MAX_FRAMES), "-q:v", "2", pattern
    ], 240000);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    if (!files.length) throw new Error("No video frames could be extracted for OCR.");
    const observations = Array.isArray(resumeState.observations) ? resumeState.observations.slice() : [];
    const providersUsed = new Set(Array.isArray(resumeState.providersUsed) ? resumeState.providersUsed : []);
    const modelsUsed = new Set(Array.isArray(resumeState.modelsUsed) ? resumeState.modelsUsed : []);
    const completedFrames = Math.max(0, Math.min(files.length, Number(resumeState.completedFrames) || 0));
    console.info("[OCR] Vision processing", files.length, "frames at", intervalSeconds, "second intervals; resuming at", completedFrames + 1);
    for (let offset = completedFrames; offset < files.length; offset += FRAMES_PER_REQUEST) {
      const batchFiles = files.slice(offset, offset + FRAMES_PER_REQUEST);
      const frames = batchFiles.map((name, localIndex) => ({
        id: offset + localIndex + 1,
        timestampSeconds: (offset + localIndex) * intervalSeconds,
        path: path.join(tempDir, name)
      }));
      const result = await recognizeFramesWithFallback(frames);
      providersUsed.add(result.provider);
      modelsUsed.add(result.model);
      const texts = result.texts;
      for (let index = 0; index < frames.length; index += 1) {
        const text = texts[index];
        if (text.length > 1) observations.push({ text, timestampSeconds: frames[index].timestampSeconds, frameIndex: frames[index].id });
      }
      const checkpoint = {
        completedFrames: offset + batchFiles.length,
        observations,
        providersUsed: Array.from(providersUsed),
        modelsUsed: Array.from(modelsUsed)
      };
      await onProgress({
        stage: "recognizing",
        progress: Math.min(99, 5 + Math.floor(((offset + batchFiles.length) / files.length) * 94)),
        processedFrames: offset + batchFiles.length,
        totalFrames: files.length,
        checkpoint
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
            confidence: null,
            confirmations: pending.confirmations,
            verification: "vision-confirmed-consecutive-frames"
          });
        } else if (pending.confirmations > 2) {
          const last = confirmed[confirmed.length - 1];
          if (last && last.text === pending.text) {
            last.lastSeenSeconds = pending.lastSeenSeconds;
            last.confirmations = pending.confirmations;
          }
        }
      } else {
        pending = {
          text: observation.text,
          timestampSeconds: observation.timestampSeconds,
          lastSeenSeconds: observation.timestampSeconds,
          firstFrameIndex: observation.frameIndex,
          lastFrameIndex: observation.frameIndex,
          confirmations: 1
        };
      }
    }
    await onProgress({ stage: "completed", progress: 100, processedFrames: files.length, totalFrames: files.length, checkpoint: { completedFrames: files.length, observations, providersUsed: Array.from(providersUsed), modelsUsed: Array.from(modelsUsed) } });
    return {
      engine: "Vision OCR",
      model: Array.from(modelsUsed).join(" -> "),
      provider: Array.from(providersUsed).join(" -> "),
      cues: confirmed,
      sampledFrames: files.length,
      intervalSeconds,
      minimumConfirmations: 2,
      reviewRequired: true,
      elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
      note: "Only clearly read subtitle text repeated in at least two adjacent sampled frames is returned. One-frame, uncertain, blurred, or unreadable text is excluded. OCR confidence is not supplied by the model."
    };
  } catch (error) {
    console.error("[OCR] Subtitle extraction failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
