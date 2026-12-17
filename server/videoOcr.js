import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MODEL = process.env.OPENAI_OCR_MODEL || "gpt-6.1-terra";
const API_URL = "https://api.openai.com/v1/responses";
const MAX_FRAMES = 300;
const FRAMES_PER_REQUEST = 4;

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

async function recognizeFrames(frames, apiKey) {
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      frames: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { id: { type: "integer" }, text: { type: "string" } },
          required: ["id", "text"]
        }
      }
    },
    required: ["frames"]
  };
  const content = [{
    type: "input_text",
    text: "Read only clearly visible subtitle text from each numbered video frame. These are movie frames, usually with subtitles near the bottom. Return one object for every frame id. Copy the original characters exactly, preserving simplified/traditional Chinese, punctuation, and line order. Do not translate, paraphrase, repair, infer, use plot context, or describe the image. If the subtitle is absent, blurred, cut off, or uncertain, return an empty text for that frame. Do not combine text from different frames."
  }];
  for (const frame of frames) {
    const bytes = await readFile(frame.path);
    content.push({ type: "input_text", text: "Frame id " + frame.id + ", video timestamp " + frame.timestampSeconds + " seconds:" });
    content.push({ type: "input_image", image_url: "data:image/jpeg;base64," + bytes.toString("base64"), detail: "original" });
  }
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: MODEL,
          input: [{ role: "user", content }],
          text: { format: { type: "json_schema", name: "frame_subtitle_ocr", strict: true, schema } },
          max_output_tokens: 3000
        }),
        signal: AbortSignal.timeout(120000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error("OpenAI OCR (" + response.status + "): " + (payload?.error?.message || "Vision request failed.").slice(0, 500));
        error.status = response.status;
        if ((response.status === 429 || response.status >= 500) && attempt < 3) {
          lastError = error;
          await new Promise(resolve => setTimeout(resolve, attempt * 1500));
          continue;
        }
        throw error;
      }
      const raw = responseText(payload);
      if (!raw) throw new Error("OpenAI Vision returned an empty OCR response.");
      const parsed = JSON.parse(raw.replace(/^\uFEFF/u, ""));
      if (!Array.isArray(parsed.frames) || parsed.frames.length !== frames.length) throw new Error("OpenAI OCR frame count did not match the request.");
      const byId = new Map();
      for (const item of parsed.frames) {
        if (!Number.isSafeInteger(item.id) || typeof item.text !== "string" || byId.has(item.id)) throw new Error("OpenAI OCR returned invalid frame data.");
        byId.set(item.id, normalizeCue(item.text));
      }
      return frames.map(frame => byId.get(frame.id) || "");
    } catch (error) {
      lastError = error;
      if (attempt < 3 && (!error.status || error.status >= 500 || error.status === 429)) {
        await new Promise(resolve => setTimeout(resolve, attempt * 1000));
        continue;
      }
      throw error;
    }
  }
  throw lastError || new Error("OpenAI OCR failed.");
}

export async function extractClearSubtitleText(videoPath, intervalSeconds = 1, onProgress = () => {}) {
  const apiKey = process.env.OPENAI_API_KEY || "";
  if (!apiKey) throw new Error("OPENAI_API_KEY is required for OpenAI Vision OCR.");
  const startedAt = Date.now();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-openai-ocr-"));
  try {
    const pattern = path.join(tempDir, "frame-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vf", "crop=iw:ih*0.5:0:ih*0.5,scale=w='min(1600,iw)':h=-2:flags=lanczos,format=gray,eq=contrast=1.12:brightness=0.01,fps=1/" + intervalSeconds,
      "-frames:v", String(MAX_FRAMES), "-q:v", "2", pattern
    ], 240000);
    const files = (await readdir(tempDir)).filter(name => name.endsWith(".jpg")).sort();
    if (!files.length) throw new Error("No video frames could be extracted for OCR.");
    const observations = [];
    console.info("[OCR] OpenAI Vision processing", files.length, "frames at", intervalSeconds, "second intervals.");
    for (let offset = 0; offset < files.length; offset += FRAMES_PER_REQUEST) {
      const batchFiles = files.slice(offset, offset + FRAMES_PER_REQUEST);
      const frames = batchFiles.map((name, localIndex) => ({
        id: offset + localIndex + 1,
        timestampSeconds: (offset + localIndex) * intervalSeconds,
        path: path.join(tempDir, name)
      }));
      const texts = await recognizeFrames(frames, apiKey);
      for (let index = 0; index < frames.length; index += 1) {
        const text = texts[index];
        if (text.length > 1) observations.push({ text, timestampSeconds: frames[index].timestampSeconds, frameIndex: frames[index].id });
      }
      onProgress({
        stage: "recognizing",
        progress: Math.min(99, 5 + Math.floor(((offset + batchFiles.length) / files.length) * 94)),
        processedFrames: offset + batchFiles.length,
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
            confidence: null,
            confirmations: pending.confirmations,
            verification: "openai-vision-confirmed-consecutive-frames"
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
    onProgress({ stage: "completed", progress: 100, processedFrames: files.length, totalFrames: files.length });
    return {
      engine: "OpenAI Vision OCR",
      model: MODEL,
      cues: confirmed,
      sampledFrames: files.length,
      intervalSeconds,
      minimumConfirmations: 2,
      reviewRequired: true,
      elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
      note: "Only clearly read subtitle text repeated in at least two adjacent sampled frames is returned. One-frame, uncertain, blurred, or unreadable text is excluded. OCR confidence is not supplied by the model."
    };
  } catch (error) {
    console.error("[OCR] OpenAI Vision failed:", error.message || error);
    throw error;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
