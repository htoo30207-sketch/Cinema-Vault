import express from "express";
import multer from "multer";
import { spawn } from "node:child_process";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, mkdirSync } from "node:fs";
import { appendFile, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractClearSubtitleText } from "./server/videoOcr.js";
import { transcribeClearSpeech } from "./server/audioAsr.js";
import { alignCuesToWordTimestamps } from "./server/audioAlignment.js";
import { detectSpeakerGenders } from "./server/speakerDetection.js";
import { joinFilterChain, joinFilterGraph } from "./server/ffmpegFilters.js";
import { buildAudioTrackTimeline } from "./server/audioTimeline.js";
import { parseSpeakerCue, resolveSpeakerVoice, stripSpeakerLabels, validateSpeakerVoiceMap } from "./server/speakerVoice.js";
import { buildSubtitleTimingsFromAudioTracks } from "./server/subtitleTiming.js";
import { getVideoStretchPolicy, isAcceptablePerSceneVideoTiming, assertAudioFitsVideo } from "./server/videoSyncPolicy.js";
import { normalizeBurmeseSubtitleText, getSubtitleFontSize, getSubtitleFontFamily } from "./server/burmeseSubtitle.js";
import { splitNarrationIntoCues } from "./server/narrationCues.js";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || "/tmp/cinema-vault";
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const OUTPUT_DIR = path.join(DATA_DIR, "outputs");
const MAX_UPLOAD_MB = Math.max(500, Math.min(1000, Number(process.env.MAX_UPLOAD_MB) || 500));
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const MAX_STORAGE_OBJECT_BYTES = 40 * 1024 * 1024;

for (const dir of [DATA_DIR, UPLOAD_DIR, OUTPUT_DIR]) mkdirSync(dir, { recursive: true });
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

// Bind the HTTP port immediately. Railway must be able to reach the process
// while remote video/media indexes are being restored from Supabase.
let startupReady = false;
let startupError = "";
app.get("/healthz", (_req, res) => {
  res.status(startupReady ? 200 : 503).json({
    status: startupReady ? "ready" : "starting",
    ...(startupError ? { error: startupError } : {})
  });
});
app.use((req, res, next) => {
  if (req.path.startsWith("/api/") && !startupReady) {
    return res.status(503).json({
      error: startupError || "Cinema Vault is restoring saved data. Please retry shortly.",
      status: "starting"
    });
  }
  next();
});
app.listen(PORT, "0.0.0.0", () => {
  console.log("Cinema Vault HTTP server listening on port " + PORT);
});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, randomUUID() + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = [".mp4", ".mov", ".m4v", ".webm", ".mkv"];
    if (!allowed.includes(ext)) return cb(new Error("Unsupported video format. Use MP4, MOV, M4V, WebM, or MKV."));
    cb(null, true);
  }
});
const recapAssetUpload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024, files: 11 }
});


const recapAssets = new Map();
const videos = new Map();
const jobs = new Map();
const videoRestoreTasks = new Map();
let processingQueue = Promise.resolve();
let processingTaskSequence = 0;
function enqueueProcessing(task, label = "media task") {
  const taskId = ++processingTaskSequence;
  const queuedAt = Date.now();
  console.info("[media-queue] Queued", taskId, label);
  const execute = async () => {
    const waitMs = Date.now() - queuedAt;
    console.info("[media-queue] Started", taskId, label, "after", Math.round(waitMs / 1000), "seconds waiting");
    const startedAt = Date.now();
    try {
      return await task();
    } finally {
      console.info("[media-queue] Finished", taskId, label, "in", Math.round((Date.now() - startedAt) / 1000), "seconds");
    }
  };
  const result = processingQueue.then(execute, execute);
  processingQueue = result.catch(() => {});
  return result;
}
const CATALOG_PATH = path.join(DATA_DIR, "catalog.json");
const VIDEO_INDEX_PATH = path.join(DATA_DIR, "videos.json");

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const hasRemoteCatalog = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const SUPABASE_STATE_URL = hasRemoteCatalog ? SUPABASE_URL + "/rest/v1/app_state" : "";
const SUPABASE_VIDEO_ASSETS_URL = hasRemoteCatalog ? SUPABASE_URL + "/rest/v1/video_assets" : "";
const SUPABASE_MEDIA_ASSETS_URL = hasRemoteCatalog ? SUPABASE_URL + "/rest/v1/media_assets" : "";
const SUPABASE_PROCESSING_JOBS_URL = hasRemoteCatalog ? SUPABASE_URL + "/rest/v1/processing_jobs" : "";
const SUPABASE_STORAGE_OBJECT_URL = hasRemoteCatalog ? SUPABASE_URL + "/storage/v1/object" : "";

async function supabaseResumableUpload(bucket, objectPath, body, contentType) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const metadata = [
    ["bucketName", bucket],
    ["objectName", objectPath],
    ["contentType", contentType],
    ["cacheControl", "3600"]
  ].map(([key, value]) => key + " " + Buffer.from(value, "utf8").toString("base64")).join(",");
  const headers = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY,
    "Tus-Resumable": "1.0.0",
    "Upload-Length": String(bytes.length),
    "Upload-Metadata": metadata,
    "x-upsert": "false"
  };
  const created = await fetch(SUPABASE_URL + "/storage/v1/upload/resumable", {
    method: "POST",
    headers
  });
  if (created.status !== 201) {
    throw new Error("Supabase resumable upload session failed (" + created.status + "): " + (await created.text()).slice(0, 1000));
  }
  const location = created.headers.get("location");
  if (!location) throw new Error("Supabase resumable upload did not return an upload location.");
  const uploadUrl = new URL(location, SUPABASE_URL).toString();
  const chunkBytes = 6 * 1024 * 1024;
  let offset = 0;
  while (offset < bytes.length) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkBytes, bytes.length));
    const patched = await fetch(uploadUrl, {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: "Bearer " + SUPABASE_SERVICE_ROLE_KEY,
        "Tus-Resumable": "1.0.0",
        "Upload-Offset": String(offset),
        "Content-Type": "application/offset+octet-stream"
      },
      body: chunk
    });
    if (patched.status !== 204) {
      throw new Error("Supabase resumable upload chunk failed at " + offset + " bytes (" + patched.status + "): " + (await patched.text()).slice(0, 1000));
    }
    const nextOffset = Number(patched.headers.get("upload-offset"));
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) {
      throw new Error("Supabase resumable upload returned an invalid next offset.");
    }
    offset = nextOffset;
    console.info("[storage] Resumable upload progress", bucket, objectPath, offset, "/", bytes.length);
  }
}

async function supabaseObjectRequest(method, bucket, objectPath, body, contentType = "application/octet-stream") {
  if (method === "POST" && body && Buffer.byteLength(body) > 8 * 1024 * 1024) {
    await supabaseResumableUpload(bucket, objectPath, body, contentType);
    return null;
  }
  const response = await fetch(SUPABASE_STORAGE_OBJECT_URL + "/" + bucket + "/" + objectPath, {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": contentType,
      ...(method === "POST" ? { "x-upsert": "false" } : {})
    },
    ...(body ? { body } : {})
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error("Supabase video storage failed (" + response.status + "): " + detail);
  }
  return method === "GET" ? Buffer.from(await response.arrayBuffer()) : null;
}

async function supabaseStorageRequest(method, objectPath, body, contentType = "application/octet-stream") {
  return supabaseObjectRequest(method, "source-videos", objectPath, body, contentType);
}

async function deleteSourceVideoAsset(objectPath, storedName) {
  if (!objectPath) return;
  const paths = [objectPath];
  if (objectPath.endsWith(".manifest.json")) {
    const manifest = JSON.parse((await supabaseStorageRequest("GET", objectPath)).toString("utf8"));
    for (const part of manifest.parts || []) if (typeof part?.objectPath === "string" && path.basename(part.objectPath) === part.objectPath && part.objectPath.startsWith(storedName + ".part-")) paths.push(part.objectPath);
  }
  await Promise.all(paths.map(item => supabaseStorageRequest("DELETE", item).catch(error => { if (!/404|not found/i.test(error.message || "")) throw error; })));
}
async function persistSourceVideoAsset(filePath, storedName, contentType) {
  const info = await stat(filePath);
  const parts = [];
  const uploadedPaths = [];
  try {
    let partIndex = 0;
    for await (const chunk of createReadStream(filePath, { highWaterMark: MAX_STORAGE_OBJECT_BYTES })) {
      const partName = storedName + ".part-" + String(partIndex).padStart(4, "0");
      await supabaseStorageRequest("POST", partName, chunk, contentType);
      uploadedPaths.push(partName);
      parts.push({ objectPath: partName, size: chunk.length });
      partIndex += 1;
    }
    if (!parts.length) throw new Error("Uploaded source video was empty.");
    const manifestName = storedName + ".manifest.json";
    const manifest = Buffer.from(JSON.stringify({ version: 1, filename: storedName, contentType, size: info.size, parts }), "utf8");
    await supabaseStorageRequest("POST", manifestName, manifest, "application/json");
    uploadedPaths.push(manifestName);
    return { objectPath: manifestName };
  } catch (error) {
    await Promise.all(uploadedPaths.map(objectPath => supabaseStorageRequest("DELETE", objectPath).catch(() => {})));
    throw error;
  }
}


async function supabaseMediaAssetsRequest(method, body) {
  const response = await fetch(SUPABASE_MEDIA_ASSETS_URL + (method === "GET" ? "?select=id,bucket,object_path,filename,content_type,size&order=created_at.desc" : "?on_conflict=bucket,object_path"), {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error("Supabase media library failed (" + response.status + "): " + detail);
  }
  return method === "GET" ? response.json() : null;
}

async function persistGeneratedAsset(filename, bucket, contentType) {
  if (!hasRemoteCatalog) return;
  const filePath = path.join(OUTPUT_DIR, filename);
  const info = await stat(filePath);
  const uploadedPaths = [];
  const metadataRows = [];
  try {
    if (info.size <= MAX_STORAGE_OBJECT_BYTES) {
      await supabaseObjectRequest("POST", bucket, filename, await readFile(filePath), contentType);
      uploadedPaths.push(filename);
      metadataRows.push({
        id: randomUUID(), bucket, object_path: filename, filename,
        content_type: contentType, size: info.size
      });
    } else {
      const parts = [];
      let partIndex = 0;
      for await (const chunk of createReadStream(filePath, { highWaterMark: MAX_STORAGE_OBJECT_BYTES })) {
        const partName = filename + ".part-" + String(partIndex).padStart(4, "0");
        await supabaseObjectRequest("POST", bucket, partName, chunk, contentType);
        uploadedPaths.push(partName);
        parts.push({ objectPath: partName, size: chunk.length });
        metadataRows.push({
          id: randomUUID(), bucket, object_path: partName, filename: partName,
          content_type: contentType, size: chunk.length
        });
        console.info("[storage] Stored generated media part", bucket, partName, chunk.length, "bytes");
        partIndex += 1;
      }
      if (!parts.length) throw new Error("Generated media file was empty during chunked storage.");
      const manifestName = filename + ".manifest.json";
      const manifest = Buffer.from(JSON.stringify({
        version: 1, filename, contentType, size: info.size, parts
      }), "utf8");
      await supabaseObjectRequest("POST", bucket, manifestName, manifest, "application/json");
      uploadedPaths.push(manifestName);
      metadataRows.push({
        id: randomUUID(), bucket, object_path: manifestName, filename: manifestName,
        content_type: "application/json", size: manifest.length
      });
      console.info("[storage] Stored generated media manifest", bucket, manifestName, "parts", parts.length, "total bytes", info.size);
    }
    await supabaseMediaAssetsRequest("POST", metadataRows);
  } catch (error) {
    await Promise.all(uploadedPaths.map(objectPath =>
      supabaseObjectRequest("DELETE", bucket, objectPath).catch(cleanupError =>
        console.error("Generated media upload cleanup failed:", objectPath, cleanupError.message || cleanupError)
      )
    ));
    throw error;
  }
}

async function deleteGeneratedAsset(filename, bucket) {
  if (!hasRemoteCatalog) return;
  const records = await supabaseMediaAssetsRequest("GET");
  const matches = Array.isArray(records) ? records.filter(item =>
    item?.bucket === bucket && typeof item.filename === "string" &&
    (item.filename === filename || item.filename === filename + ".manifest.json" || item.filename.startsWith(filename + ".part-"))
  ) : [];
  if (!matches.length) {
    await supabaseObjectRequest("DELETE", bucket, filename).catch(error => {
      if (!/404|not found/i.test(error.message || "")) throw error;
    });
    return;
  }
  for (const item of matches) {
    const rowUrl = SUPABASE_MEDIA_ASSETS_URL + "?bucket=eq." + encodeURIComponent(bucket) + "&object_path=eq." + encodeURIComponent(item.object_path);
    const response = await fetch(rowUrl, {
      method: "DELETE",
      headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Prefer: "return=minimal" }
    });
    if (!response.ok) throw new Error("Supabase media metadata cleanup failed (" + response.status + ").");
    await supabaseObjectRequest("DELETE", bucket, item.object_path).catch(error => {
      if (!/404|not found/i.test(error.message || "")) throw error;
    });
  }
}

async function restoreGeneratedAssets() {
  if (!hasRemoteCatalog) return;
  const records = await supabaseMediaAssetsRequest("GET");
  if (!Array.isArray(records)) throw new Error("Supabase media library returned an invalid response.");
  const chunkedPaths = new Set();
  const manifests = records.filter(item =>
    item && ["generated-clips", "tts-audio"].includes(item.bucket) &&
    typeof item.filename === "string" && item.filename.endsWith(".manifest.json") &&
    typeof item.object_path === "string" && path.basename(item.object_path) === item.object_path
  );
  for (const item of manifests) {
    try {
      const manifestBytes = await supabaseObjectRequest("GET", item.bucket, item.object_path);
      const manifest = JSON.parse(manifestBytes.toString("utf8"));
      if (manifest?.version !== 1 || typeof manifest.filename !== "string" ||
        path.basename(manifest.filename) !== manifest.filename || !Array.isArray(manifest.parts) ||
        !Number.isSafeInteger(manifest.size) || manifest.size < 1) {
        throw new Error("Invalid generated media chunk manifest.");
      }
      const localPath = path.join(OUTPUT_DIR, manifest.filename);
      for (const part of manifest.parts) {
        if (typeof part?.objectPath !== "string" || path.basename(part.objectPath) !== part.objectPath ||
          !part.objectPath.startsWith(manifest.filename + ".part-")) {
          throw new Error("Invalid generated media chunk path in manifest.");
        }
        chunkedPaths.add(part.objectPath);
      }
      chunkedPaths.add(item.filename);
      if (existsSync(localPath)) continue;
      const buffers = [];
      let restoredSize = 0;
      for (const part of manifest.parts) {
        const bytes = await supabaseObjectRequest("GET", item.bucket, part.objectPath);
        if (bytes.length !== part.size) throw new Error("Generated media chunk size mismatch: " + part.objectPath);
        buffers.push(bytes);
        restoredSize += bytes.length;
      }
      if (restoredSize !== manifest.size) throw new Error("Generated media restored size mismatch.");
      const complete = Buffer.concat(buffers, restoredSize);
      await writeFile(localPath, complete, { flag: "wx" }).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
      console.info("[storage] Restored chunked generated media", manifest.filename, restoredSize, "bytes");
    } catch (error) {
      console.error("Could not restore chunked generated media:", item.filename, error.message || error);
    }
  }
  for (const item of records) {
    if (!item || !["generated-clips", "tts-audio"].includes(item.bucket) ||
      typeof item.object_path !== "string" || path.basename(item.object_path) !== item.object_path ||
      typeof item.filename !== "string" || path.basename(item.filename) !== item.filename ||
      chunkedPaths.has(item.filename) || item.filename.includes(".part-") || item.filename.endsWith(".manifest.json")) continue;
    try {
      const localPath = path.join(OUTPUT_DIR, item.filename);
      if (existsSync(localPath)) continue;
      const bytes = await supabaseObjectRequest("GET", item.bucket, item.object_path);
      await writeFile(localPath, bytes, { flag: "wx" }).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
    } catch (error) {
      console.error("Could not restore generated media asset:", item.filename, error.message || error);
    }
  }
}
async function supabaseVideoAssetsRequest(method, body) {
  const response = await fetch(SUPABASE_VIDEO_ASSETS_URL + (method === "GET" ? "?select=id,original_filename,stored_name,object_path,duration,size,format,uploaded_at&order=uploaded_at.desc" : "?on_conflict=id"), {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error("Supabase video library failed (" + response.status + "): " + detail);
  }
  return method === "GET" ? response.json() : null;
}

async function supabaseJobsRequest(method, jobId, body) {
  const query = method === "GET" ? "?id=eq." + encodeURIComponent(jobId) + "&select=payload,status" : "?on_conflict=id";
  const response = await fetch(SUPABASE_PROCESSING_JOBS_URL + query, {
    method,
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) throw new Error("Supabase processing-job storage failed (" + response.status + "): " + (await response.text()).slice(0, 1000));
  return method === "GET" ? response.json() : null;
}
async function saveJob(job) {
  jobs.set(job.id, job);
  if (hasRemoteCatalog) await supabaseJobsRequest("POST", job.id, [{ id: job.id, payload: job, status: job.status, updated_at: new Date().toISOString() }]);
}
async function updateJob(job) {
  jobs.set(job.id, job);
  if (hasRemoteCatalog) {
    const response = await fetch(SUPABASE_PROCESSING_JOBS_URL + "?id=eq." + encodeURIComponent(job.id), {
      method: "PATCH", headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ payload: job, status: job.status, updated_at: new Date().toISOString() })
    });
    if (!response.ok) throw new Error("Could not update saved processing-job status (" + response.status + ").");
  }
}
async function restoreProcessingJobs() {
  if (!hasRemoteCatalog) return;
  const response = await fetch(SUPABASE_PROCESSING_JOBS_URL + "?status=eq.processing&select=id,payload", { headers: { apikey: SUPABASE_SERVICE_ROLE_KEY } });
  if (!response.ok) throw new Error("Could not restore processing jobs (" + response.status + ").");
  for (const record of await response.json()) {
    const job = record.payload;
    if (!job || typeof job.id !== "string") continue;
    job.status = "failed";
    job.error = "Server restarted before this processing task finished. Please start it again; your uploaded source video is still saved.";
    job.failedAt = Date.now();
    await updateJob(job);
  }
}

async function supabaseStateRequest(method, body) {
  const response = await fetch(SUPABASE_STATE_URL + (method === "GET" ? "?id=eq.1&select=payload" : "?on_conflict=id"), {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(method === "POST" ? { Prefer: "resolution=merge-duplicates,return=minimal" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error("Supabase catalog storage failed (" + response.status + "): " + detail);
  }
  return method === "GET" ? response.json() : null;
}

async function persistVideoIndex() {
  const records = [...videos.values()].map(video => ({
    id: video.id,
    original_filename: video.filename,
    stored_name: video.storedName,
    object_path: video.objectPath,
    duration: video.duration,
    size: video.size,
    format: video.format,
    uploaded_at: video.uploadedAt
  }));
  if (hasRemoteCatalog) {
    if (records.length) await supabaseVideoAssetsRequest("POST", records);
    return;
  }
  const localRecords = [...videos.values()].map(({ id, filename, storedName, duration, size, format, uploadedAt }) => ({
    id, filename, storedName, duration, size, format, uploadedAt
  }));
  const tempPath = VIDEO_INDEX_PATH + ".tmp";
  await writeFile(tempPath, JSON.stringify(localRecords, null, 2), "utf8");
  await rename(tempPath, VIDEO_INDEX_PATH);
}

async function restoreVideoIndex() {
  if (hasRemoteCatalog) {
    const records = await supabaseVideoAssetsRequest("GET");
    if (!Array.isArray(records)) throw new Error("Supabase video library returned an invalid response.");
    for (const item of records) {
      if (!item || typeof item.id !== "string" || typeof item.stored_name !== "string" ||
        typeof item.object_path !== "string" || path.basename(item.stored_name) !== item.stored_name ||
        !/^[0-9a-f-]{36}$/i.test(item.id) || (item.object_path !== item.stored_name && item.object_path !== item.stored_name + ".manifest.json")) continue;
      videos.set(item.id, {
        id: item.id,
        filename: String(item.original_filename || item.stored_name),
        storedName: item.stored_name,
        objectPath: item.object_path,
        path: path.join(UPLOAD_DIR, item.stored_name),
        duration: Number(item.duration) || 0,
        size: Number(item.size) || 0,
        format: String(item.format || ""),
        uploadedAt: Number(item.uploaded_at) || Date.now()
      });
    }
    return;
  }
  try {
    const records = JSON.parse(await readFile(VIDEO_INDEX_PATH, "utf8"));
    if (!Array.isArray(records)) return;
    for (const item of records) {
      if (!item || typeof item.id !== "string" || typeof item.storedName !== "string" ||
        path.basename(item.storedName) !== item.storedName) continue;
      const filePath = path.join(UPLOAD_DIR, item.storedName);
      if (!existsSync(filePath)) continue;
      videos.set(item.id, {
        id: item.id, filename: String(item.filename || item.storedName),
        storedName: item.storedName, path: filePath,
        duration: Number(item.duration) || 0, size: Number(item.size) || 0,
        format: String(item.format || ""), uploadedAt: Number(item.uploadedAt) || Date.now()
      });
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function ensureVideoAvailable(video) {
  const inFlight = videoRestoreTasks.get(video.id);
  if (inFlight) return inFlight;

  const restoreTask = (async () => {
    if (existsSync(video.path)) {
      const localInfo = await stat(video.path);
      if (!Number.isSafeInteger(video.size) || video.size <= 0 || localInfo.size === video.size) {
        return video.path;
      }
      console.warn("[storage] Removing incomplete source video cache", video.storedName, localInfo.size, "/", video.size, "bytes");
      await unlink(video.path).catch(error => { if (error.code !== "ENOENT") throw error; });
    }

    if (!hasRemoteCatalog || !video.objectPath) throw new Error("Uploaded video file is not available. Upload it again.");
    if (video.objectPath.endsWith(".manifest.json")) {
      const manifest = JSON.parse((await supabaseStorageRequest("GET", video.objectPath)).toString("utf8"));
      if (manifest?.version !== 1 || !Array.isArray(manifest.parts) || !Number.isSafeInteger(manifest.size) || manifest.size !== video.size || manifest.parts.length < 1 || manifest.parts.length > 100) throw new Error("Source video storage manifest is invalid.");
      await writeFile(video.path, Buffer.alloc(0), { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
      let restoredSize = 0;
      try {
        for (const part of manifest.parts) {
          if (typeof part?.objectPath !== "string" || path.basename(part.objectPath) !== part.objectPath || !part.objectPath.startsWith(video.storedName + ".part-") || !Number.isSafeInteger(part.size) || part.size < 1 || part.size > MAX_STORAGE_OBJECT_BYTES) throw new Error("Source video manifest contains an invalid part.");
          const bytes = await supabaseStorageRequest("GET", part.objectPath);
          if (bytes.length !== part.size) throw new Error("Source video part size mismatch: " + part.objectPath);
          await appendFile(video.path, bytes);
          restoredSize += bytes.length;
        }
        if (restoredSize !== manifest.size) throw new Error("Restored source video size does not match its manifest.");
      } catch (error) { await unlink(video.path).catch(() => {}); throw error; }
      return video.path;
    }

    const bytes = await supabaseStorageRequest("GET", video.objectPath);
    if (Number(video.size) > 0 && bytes.length !== Number(video.size)) {
      throw new Error("Restored source video size mismatch: expected " + video.size + " bytes, received " + bytes.length + " bytes.");
    }
    await writeFile(video.path, bytes, { flag: "wx" });
    console.info("[storage] Restored legacy source video", video.storedName, bytes.length, "bytes");
    return video.path;
  })();

  videoRestoreTasks.set(video.id, restoreTask);
  try {
    return await restoreTask;
  } finally {
    if (videoRestoreTasks.get(video.id) === restoreTask) videoRestoreTasks.delete(video.id);
  }
}

async function readCatalog() {
  if (hasRemoteCatalog) {
    const rows = await supabaseStateRequest("GET");
    if (Array.isArray(rows) && rows.length > 0) {
      const payload = rows[0]?.payload;
      if (!payload || !Array.isArray(payload.movies) || !Array.isArray(payload.recaps)) {
        throw new Error("Supabase contains an invalid catalog record. Existing data was left unchanged.");
      }
      return payload;
    }

    // First-time Supabase setup: preserve the live local catalog before falling
    // back to the repository seed files. This prevents an empty cloud database
    // from silently replacing movies/episodes already created in Admin Studio.
    let initial = null;
    try {
      const local = JSON.parse(await readFile(CATALOG_PATH, "utf8"));
      if (local && Array.isArray(local.movies) && Array.isArray(local.recaps)) initial = local;
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    if (!initial) {
      const [movies, recaps] = await Promise.all([
        readFile(path.join(ROOT, "data", "movies.json"), "utf8").then(JSON.parse),
        readFile(path.join(ROOT, "data", "recaps.json"), "utf8").then(JSON.parse)
      ]);
      initial = { movies, recaps };
    }
    await supabaseStateRequest("POST", { id: 1, payload: initial, updated_at: new Date().toISOString() });
    return initial;
  }
  try { return JSON.parse(await readFile(CATALOG_PATH, "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    const [movies, recaps] = await Promise.all([
      readFile(path.join(ROOT, "data", "movies.json"), "utf8").then(JSON.parse),
      readFile(path.join(ROOT, "data", "recaps.json"), "utf8").then(JSON.parse)
    ]);
    const initial = { movies, recaps };
    await writeFile(CATALOG_PATH, JSON.stringify(initial, null, 2), "utf8");
    return initial;
  }
}
async function writeCatalog(value) {
  if (!value || !Array.isArray(value.movies) || !Array.isArray(value.recaps)) throw new Error("Catalog must contain movies and recaps arrays.");
  const movieIds = new Set(), slugs = new Set(), episodeIds = new Set();
  for (const movie of value.movies) {
    if (!movie || typeof movie.id !== "string" || !movie.id.trim() || typeof movie.slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(movie.slug) || typeof movie.title !== "string" || !movie.title.trim() ||
      !Number.isInteger(Number(movie.releaseYear)) || Number(movie.releaseYear) < 1888 ||
      !Array.isArray(movie.genres) || !Array.isArray(movie.recapIds)) throw new Error("Every movie needs a unique ID, valid slug, title, year, genres, and recap IDs.");
    if (movieIds.has(movie.id) || slugs.has(movie.slug)) throw new Error("Movie IDs and slugs must be unique.");
    movieIds.add(movie.id); slugs.add(movie.slug);
  }
  for (const collection of value.recaps) {
    if (!collection || typeof collection.movieId !== "string" || !movieIds.has(collection.movieId) || !Array.isArray(collection.episodes)) throw new Error("Every recap collection must belong to an existing movie.");
    for (const episode of collection.episodes) {
      if (!episode || typeof episode.id !== "string" || !episode.id.trim() || episodeIds.has(episode.id) ||
        episode.movieId !== collection.movieId || typeof episode.title !== "string" || !episode.title.trim() ||
        !Number.isInteger(Number(episode.episodeNumber)) || Number(episode.episodeNumber) < 1 || typeof episode.videoUrl !== "string") {
        throw new Error("Every episode needs a unique ID, title, valid number, movie link, and video URL.");
      }
      episodeIds.add(episode.id);
    }
  }
  if (hasRemoteCatalog) {
    await supabaseStateRequest("POST", { id: 1, payload: value, updated_at: new Date().toISOString() });
    return;
  }
  const tempPath = CATALOG_PATH + ".tmp";
  await writeFile(tempPath, JSON.stringify(value, null, 2), "utf8");
  await rename(tempPath, CATALOG_PATH);
}
const ADMIN_SESSION_COOKIE = "cv_admin_session";
const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;
const adminLoginAttempts = new Map();
function safeEqualText(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
function adminSessionSignature(expiresAt) {
  return createHmac("sha256", process.env.ADMIN_API_KEY || "").update("cinema-vault-admin:" + expiresAt).digest("hex");
}
function getAdminSession(req) {
  const cookieHeader = String(req.headers.cookie || "");
  const item = cookieHeader.split(";").map(v => v.trim()).find(v => v.startsWith(ADMIN_SESSION_COOKIE + "="));
  if (!item) return false;
  const token = decodeURIComponent(item.slice(ADMIN_SESSION_COOKIE.length + 1));
  const [expiresAt, signature] = token.split(".");
  if (!/^\d+$/.test(expiresAt || "") || Number(expiresAt) < Math.floor(Date.now() / 1000)) return false;
  return safeEqualText(adminSessionSignature(expiresAt), signature);
}
function requireAdmin(req, res, next) {
  if (!process.env.ADMIN_API_KEY) return res.status(503).json({ error: "Admin access is not configured. Set ADMIN_API_KEY in Railway → cinema-vault → Variables." });
  if (!getAdminSession(req)) return res.status(401).json({ error: "Admin session expired. Enter the admin key again." });
  next();
}
function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (!origin) return res.status(403).json({ error: "Admin changes require a same-origin browser request." });
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.protocol !== "https:" || parsedOrigin.host !== req.get("host")) return res.status(403).json({ error: "Cross-origin admin request blocked." });
  } catch { return res.status(403).json({ error: "Invalid request origin." }); }
  next();
}
app.post("/api/admin/login", (req, res) => {
  if (!process.env.ADMIN_API_KEY) return res.status(503).json({ error: "Admin access is not configured. Set ADMIN_API_KEY in Railway → cinema-vault → Variables." });
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const attempt = adminLoginAttempts.get(ip) || { count: 0, blockedUntil: 0 };
  if (attempt.blockedUntil > now) return res.status(429).json({ error: "Too many failed attempts. Wait 15 minutes and try again." });
  if (!safeEqualText(process.env.ADMIN_API_KEY, req.body?.key)) {
    attempt.count += 1;
    if (attempt.count >= 5) { attempt.count = 0; attempt.blockedUntil = now + 15 * 60 * 1000; }
    adminLoginAttempts.set(ip, attempt);
    return res.status(401).json({ error: "Admin key is incorrect." });
  }
  adminLoginAttempts.delete(ip);
  const expiresAt = String(Math.floor(now / 1000) + ADMIN_SESSION_TTL_SECONDS);
  const token = expiresAt + "." + adminSessionSignature(expiresAt);
  res.set("Cache-Control", "no-store");
  res.set("Set-Cookie", ADMIN_SESSION_COOKIE + "=" + encodeURIComponent(token) + "; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=" + ADMIN_SESSION_TTL_SECONDS);
  res.json({ ok: true, expiresIn: ADMIN_SESSION_TTL_SECONDS });
});
app.post("/api/admin/logout", (req, res) => {
  res.set("Set-Cookie", ADMIN_SESSION_COOKIE + "=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0");
  res.set("Cache-Control", "no-store").json({ ok: true });
});
app.get("/api/catalog/movies", async (_req, res) => {
  try { res.set("Cache-Control", "no-store"); res.json((await readCatalog()).movies); }
  catch (error) { res.status(500).json({ error: error.message || "Could not load movie catalog." }); }
});
app.get("/api/catalog/recaps", async (_req, res) => {
  try { res.set("Cache-Control", "no-store"); res.json((await readCatalog()).recaps); }
  catch (error) { res.status(500).json({ error: error.message || "Could not load recap catalog." }); }
});
app.get("/api/admin/status", (_req, res) => res.json({ configured: Boolean(process.env.ADMIN_API_KEY) }));
app.get("/api/admin/catalog", requireAdmin, async (_req, res) => {
  try {
    const catalog = await readCatalog();
    const uploads = [...videos.values()].map(video => ({ id: video.id, filename: video.filename, duration: video.duration, size: video.size, format: video.format, url: "/source/" + encodeURIComponent(video.storedName) }));
    res.set("Cache-Control", "no-store").json({ ...catalog, uploads });
  } catch (error) { res.status(500).json({ error: error.message || "Could not load admin catalog." }); }
});
app.put("/api/admin/catalog", requireAdmin, requireSameOrigin, async (req, res) => {
  try { await writeCatalog(req.body); res.json({ ok: true, savedAt: new Date().toISOString() }); }
  catch (error) { res.status(400).json({ error: error.message || "Could not save catalog." }); }
});

function appendTail(current, chunk, maxBytes = 64 * 1024) {
  return (current + chunk.toString()).slice(-maxBytes);
}

function run(command, args, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1000, options.timeoutMs) : 10 * 60 * 1000;
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timeoutHandle;
    let killHandle;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      clearTimeout(killHandle);
      if (error) reject(error);
      else resolve(value);
    };
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      console.error("[media-process] Timed out; stopping child", command, "after", timeoutMs, "ms");
      child.kill("SIGTERM");
      killHandle = setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutMs);
    let progressBuffer = "";
    child.stdout.on("data", chunk => {
      stdout = appendTail(stdout, chunk);
      if (typeof options.onProgress === "function") {
        progressBuffer += chunk.toString();
        const lines = progressBuffer.split(/\r?\n/);
        progressBuffer = lines.pop() || "";
        const progress = {};
        for (const line of lines) {
          const separator = line.indexOf("=");
          if (separator > 0) progress[line.slice(0, separator)] = line.slice(separator + 1);
          if (line.startsWith("progress=")) {
            try { options.onProgress(progress); } catch (error) { console.error("[media-process] Progress callback failed:", error.message || error); }
          }
        }
      }
    });
    child.stderr.on("data", chunk => { stderr = appendTail(stderr, chunk, 16 * 1024); });
    child.on("error", error => finish(error));
    child.on("close", code => {
      const elapsedMs = Date.now() - startedAt;
      if (timedOut) {
        finish(new Error(command + " timed out after " + Math.round(elapsedMs / 1000) + " seconds. " + (stderr.slice(-2500) || "No stderr output was produced.")));
      } else if (code === 0) {
        finish(null, stdout.trim());
      } else {
        finish(new Error(stderr.slice(-3000) || command + " exited with code " + code));
      }
    });
  });
}

async function probe(filePath) {
  const raw = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration,size,format_name:stream=codec_type", "-of", "json", filePath]);
  const parsed = JSON.parse(raw);
  const info = parsed.format || {};
  const hasVideo = (parsed.streams || []).some(stream => stream.codec_type === "video");
  const duration = Number(info.duration);
  if (!hasVideo) throw new Error("This file does not contain a readable video stream.");
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Could not read video duration. The file may be damaged or unsupported.");
  return { duration, size: Number(info.size || 0), format: String(info.format_name || "") };
}

function translationProviders() {
  const providers = [];
  if (process.env.GEMINI_API_KEY) providers.push({
    name: "Google Gemini",
    model: process.env.GEMINI_TRANSLATION_MODEL || "gemini-3.8-flash",
    request: async (instructions, numbered) => {
      const model = process.env.GEMINI_TRANSLATION_MODEL || "gemini-3.8-flash";
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(process.env.GEMINI_API_KEY), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: "user", parts: [{ text: "Translate these numbered source lines. Return one item for every id:\n" + JSON.stringify(numbered) }] }],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json" }
        }),
        signal: AbortSignal.timeout(90000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(payload?.error?.message || "Gemini translation request failed."); error.status = response.status; throw error; }
      const raw = (payload.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("").trim();
      if (!raw) throw Object.assign(new Error("Gemini returned an empty translation."), { status: 502 });
      return raw;
    }
  });
  if (process.env.GROQ_API_KEY) providers.push({
    name: "Groq",
    model: process.env.GROQ_TRANSLATION_MODEL || "openai/gpt-oss-120b",
    request: async (instructions, numbered) => {
      const model = process.env.GROQ_TRANSLATION_MODEL || "openai/gpt-oss-120b";
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          model, temperature: 0.2, response_format: { type: "json_object" },
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: "Translate these numbered source lines. Return one item for every id:\n" + JSON.stringify(numbered) }
          ]
        }),
        signal: AbortSignal.timeout(90000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { const error = new Error(payload?.error?.message || "Groq translation request failed."); error.status = response.status; throw error; }
      const raw = payload.choices?.[0]?.message?.content?.trim();
      if (!raw) throw Object.assign(new Error("Groq returned an empty translation."), { status: 502 });
      return raw;
    }
  });
  return providers;
}

app.get("/api/translation/status", (_req, res) => {
  const providers = translationProviders();
  res.set("Cache-Control", "no-store").json({
    configured: providers.length > 0,
    provider: providers.map(item => item.name).join(" -> ") || "Not configured",
    model: providers.map(item => item.model).join(" / ") || null,
    paidOpenAI: false
  });
});

app.post("/api/translate", async (req, res) => {
  const sourceText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!sourceText) return res.status(400).json({ error: "ဘာသာပြန်မည့် မူရင်းစာသားကို ထည့်ပါ။" });
  if (sourceText.length > 20000) return res.status(413).json({ error: "စာသားအရှည်သည် စာလုံး ၂၀,၀၀၀ ထက် မကျော်ရပါ။ အပိုင်းခွဲပြီး ဘာသာပြန်ပါ။" });
  const sourceLines = sourceText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!sourceLines.length) return res.status(400).json({ error: "ဘာသာပြန်မည့် စာကြောင်းများ မတွေ့ပါ။" });
  const providers = translationProviders();
  if (!providers.length) return res.status(503).json({ error: "အခမဲ့ဘာသာပြန် Model မချိတ်ဆက်ရသေးပါ။ Railway Variables တွင် GEMINI_API_KEY သို့မဟုတ် GROQ_API_KEY ကို ထည့်ပါ။" });

  const hasMyanmar = value => /[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/.test(value);
  const hasHan = value => /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(value);
  const isBurmeseOutput = value => hasMyanmar(value) && !hasHan(value);
  const instructions = [
    "You are a professional Chinese-to-Myanmar-Burmese movie recap translator.",
    "Translate every source item into natural, fluent spoken Myanmar Burmese suitable for professional narration.",
    "STRICT ONE-TO-ONE: return exactly one translation object for every input id. Never omit, merge, summarize, reorder, or combine source lines.",
    "Keep the exact id and preserve names, facts, numbers, relationships, actions, tense, and cause/effect. Do not invent context.",
    "Use only Myanmar script in translated text. Transliterate Chinese names naturally into Burmese. Do not leave Han characters, pinyin, English words, or Latin letters.",
    "If a source line is genuinely unreadable or unintelligible, return exactly 'မူရင်းစာသားကို ရှင်းလင်းစွာ မဖတ်နိုင်ပါ' for that line. Never guess.",
    "Use natural spoken Myanmar Burmese, not stiff literary/report language. Avoid repetitive sentence patterns and unnecessary filler.",
    "Return valid JSON only in this exact shape: {\"translations\":[{\"id\":1,\"text\":\"...\"}]}. Do not add explanations, speaker labels, or extra lines."
  ].join("\n");

  async function requestTranslation(lines) {
    const numbered = lines.map((line, index) => ({ id: index + 1, source: line }));
    const failures = [];
    for (const provider of providers) {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const raw = await provider.request(instructions, numbered);
          let parsed;
          try { parsed = JSON.parse(raw.replace(/^\uFEFF/, "")); }
          catch { throw Object.assign(new Error(provider.name + " မှ JSON ပုံစံမမှန်သော ဘာသာပြန်ရလဒ် ရရှိပါသည်။"), { status: 502 }); }
          const translations = parsed?.translations;
          if (!Array.isArray(translations) || translations.length !== lines.length) throw Object.assign(new Error(provider.name + " မှ ဘာသာပြန်စာကြောင်းအရေအတွက် မကိုက်ညီပါ။"), { status: 502 });
          const byId = new Map();
          for (const item of translations) {
            const id = item?.id;
            if (!Number.isSafeInteger(id) || id < 1 || id > lines.length || typeof item?.text !== "string" || !item.text.trim() || byId.has(id)) throw Object.assign(new Error(provider.name + " မှ စာကြောင်း ID/စာသားပုံစံ မမှန်ကန်ပါ။"), { status: 502 });
            const value = item.text.trim();
            if (!isBurmeseOutput(value)) throw Object.assign(new Error(provider.name + " ဘာသာပြန်ရလဒ်တွင် မြန်မာစာမဟုတ်သော စာသား ပါဝင်နေပါသည်။"), { status: 502 });
            byId.set(id, value);
          }
          if (byId.size !== lines.length || lines.some((_, index) => !byId.has(index + 1))) throw Object.assign(new Error(provider.name + " မှ မူရင်းစာကြောင်း ID အားလုံးကို မပြည့်စုံစွာ မပြန်ပေးနိုင်ပါ။"), { status: 502 });
          console.info("[translation] Completed", provider.name, provider.model, "lines", lines.length);
          return { lines: lines.map((_, index) => byId.get(index + 1)), provider: provider.name, model: provider.model };
        } catch (error) {
          const status = Number(error.status) || 502;
          failures.push(provider.name + ": " + (error.message || String(error)));
          console.warn("[translation] Provider attempt failed", provider.name, status);
          if (status === 429 || status === 403 || status === 404 || status === 400) break;
          if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 1200));
        }
      }
    }
    throw Object.assign(new Error("အခမဲ့ AI Model နှစ်ခုလုံးမှ ယခုဘာသာပြန်မှု မအောင်မြင်ပါ။ " + failures.join(" | ").slice(0, 700)), { status: 503 });
  }

  try {
    const batchSize = 4;
    const translatedLines = [];
    let usedProvider = "";
    let usedModel = "";
    for (let offset = 0; offset < sourceLines.length; offset += batchSize) {
      const result = await requestTranslation(sourceLines.slice(offset, offset + batchSize));
      translatedLines.push(...result.lines);
      usedProvider = result.provider;
      usedModel = result.model;
      console.info("[translation] Batch progress", translatedLines.length, "/", sourceLines.length);
    }
    if (translatedLines.length !== sourceLines.length) return res.status(502).json({ error: "မူရင်းစာကြောင်းအားလုံးကို ဘာသာမပြန်နိုင်သေးပါ။ မူရင်း Script ကို မပြောင်းထားပါ။ ပြန်စမ်းပါ။" });
    return res.set("Cache-Control", "no-store").json({
      translatedText: translatedLines.join("\n"), provider: usedProvider, model: usedModel,
      sourceLineCount: sourceLines.length, translatedLineCount: translatedLines.length
    });
  } catch (error) {
    console.error("[translation] Free provider chain failed", error.message || error);
    return res.status(error.status || 503).json({ error: error.message || "အခမဲ့ AI ဘာသာပြန်မှု မအောင်မြင်ပါ။" });
  }
});
app.post("/api/proofread-burmese", async (req, res) => {
  const sourceText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!sourceText) return res.status(400).json({ error: "သတ်ပုံစစ်ရန် မြန်မာစာသား ထည့်ပါ။" });
  if (sourceText.length > 20000) return res.status(413).json({ error: "တစ်ကြိမ်လျှင် စာလုံး ၂၀,၀၀၀ အထိသာ သတ်ပုံစစ်နိုင်ပါသည်။" });
  const providers = translationProviders();
  if (!providers.length) return res.status(503).json({ error: "မြန်မာစာ သတ်ပုံစစ်ရန် Gemini သို့မဟုတ် Groq API ချိတ်ဆက်ထားရန် လိုအပ်ပါသည်။" });
  const sourceLines = sourceText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const instructions = [
    "You are a professional Myanmar Burmese language proofreader and movie-recap narration editor.",
    "Correct Burmese spelling, orthography, spacing, particles, punctuation and grammar. Rewrite broken phrase fragments into complete, natural spoken Burmese sentences while preserving the original meaning.",
    "Keep the original facts, names, relationships, actions, sequence, point of view and tone exactly. Never add plot details, guesses, explanations, emotions or information not present in the input.",
    "Do not translate, summarize, shorten, embellish, or convert narration into dialogue. Do not invent missing words. If a word is uncertain, keep the closest original wording rather than guessing.",
    "Use natural Myanmar Burmese script and correct Burmese sentence punctuation. Avoid unnecessary spaces inside Burmese words. Use spaces at natural phrase boundaries.",
    "Return exactly one corrected item for every input id, in the same order. Preserve speaker labels if present. Return valid JSON only: {\"translations\":[{\"id\":1,\"text\":\"...\"}]}"
  ].join("\n");
  try {
    const corrected = [];
    for (let offset = 0; offset < sourceLines.length; offset += 4) {
      const batch = sourceLines.slice(offset, offset + 4);
      let accepted = null;
      const failures = [];
      for (const provider of providers) {
        try {
          const numbered = batch.map((source, index) => ({ id: index + 1, source }));
          const raw = await provider.request(instructions, numbered);
          const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
          const items = parsed?.translations;
          if (!Array.isArray(items) || items.length !== batch.length) throw new Error("AI response line count mismatch");
          const byId = new Map();
          for (const item of items) {
            if (!Number.isSafeInteger(item?.id) || item.id < 1 || item.id > batch.length || typeof item.text !== "string" || !item.text.trim() || byId.has(item.id)) throw new Error("AI response format invalid");
            const text = item.text.trim();
            if (!/[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/u.test(text) || /[\u3400-\u4DBF\u4E00-\u9FFF]/u.test(text)) throw new Error("AI response is not Burmese");
            byId.set(item.id, text);
          }
          if (byId.size !== batch.length) throw new Error("AI response omitted a line");
          accepted = batch.map((_, index) => byId.get(index + 1));
          break;
        } catch (error) { failures.push(provider.name + ": " + (error.message || String(error))); }
      }
      if (!accepted) throw Object.assign(new Error("မြန်မာစာ သတ်ပုံစစ်မှု မအောင်မြင်ပါ။ " + failures.join(" | ").slice(0, 500)), { status: 503 });
      corrected.push(...accepted);
    }
    return res.set("Cache-Control", "no-store").json({ correctedText: corrected.join("\n"), provider: providers[0].name, lineCount: corrected.length });
  } catch (error) {
    return res.status(error.status || 502).json({ error: error.message || "မြန်မာစာ သတ်ပုံစစ်မှု မအောင်မြင်ပါ။" });
  }
});

const getElevenLabsApiKey = () => String(process.env.ELEVENLABS_API_KEY || "")
  .trim()
  .replace(/^Bearer\s+/i, "")
  .replace(/^["']|["']$/g, "");

const getElevenLabsErrorMessage = data => {
  const detail = data?.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object") return [detail.status, detail.message].filter(Boolean).join(": ");
  return data?.message || "Unknown ElevenLabs API error.";
};

app.get("/api/tts/voices", async (_req, res) => {
  const apiKey = getElevenLabsApiKey();
  if (!apiKey) return res.status(503).json({ error: "ElevenLabs Free ချိတ်ဆက်ရန် Railway Variables ထဲတွင် ELEVENLABS_API_KEY ထည့်ရန် လိုအပ်ပါတယ်။" });
  try {
    const response = await fetch("https://api.elevenlabs.io/v2/voices?category=premade&page_size=100", {
      headers: { "xi-api-key": apiKey, Accept: "application/json" }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const upstreamMessage = getElevenLabsErrorMessage(data);
      console.error("[tts] ElevenLabs voice catalog request rejected", response.status, upstreamMessage);
      const message = response.status === 401 && /missing_permissions.*voices_read|voices_read.*missing_permissions/i.test(upstreamMessage)
        ? "ElevenLabs API Key မှာ voices_read ခွင့်ပြုချက် မရှိပါ။ ElevenLabs API Keys မှာ key အသစ်ဖန်တီးပြီး Voices Read နှင့် Text to Speech ခွင့်ပြုချက်နှစ်ခုလုံး ဖွင့်ပါ။ ထို့နောက် Railway Variables ထဲက ELEVENLABS_API_KEY ကို အသစ်နဲ့ အစားထိုးပါ။"
        : response.status === 401
          ? "ElevenLabs API Key ကို လက်မခံပါ။ Key မှန်ကန်မှုနှင့် API Key permissions ကို စစ်ပါ။"
          : "ElevenLabs voice list မရပါ (" + response.status + "): " + upstreamMessage;
      return res.status(response.status).json({ error: message });
    }
    const voices = (Array.isArray(data.voices) ? data.voices : [])
      .filter(voice => voice && voice.category === "premade" && typeof voice.voice_id === "string" && typeof voice.name === "string")
      .map(voice => ({ id: voice.voice_id, name: voice.name }));
    console.info("[tts] ElevenLabs voice catalog loaded", voices.length, "voices");
    return res.set("Cache-Control", "no-store").json({ voices });
  } catch (error) {
    console.error("[tts] ElevenLabs voice catalog request failed", error.message || error);
    return res.status(502).json({ error: error.message || "ElevenLabs voice list request failed." });
  }
});

function splitTtsText(text, limit) {
  const chars = Array.from(text);
  const chunks = [];
  let offset = 0;
  while (offset < chars.length) {
    const remaining = chars.length - offset;
    if (remaining <= limit) { chunks.push(chars.slice(offset).join("")); break; }
    const window = chars.slice(offset, offset + limit).join("");
    let boundary = -1;
    for (const match of window.matchAll(/[။!?၊\n]/g)) boundary = match.index + match[0].length;
    if (boundary < Math.floor(limit * 0.55)) {
      const space = window.lastIndexOf(" ");
      if (space >= Math.floor(limit * 0.65)) boundary = space + 1;
    }
    if (boundary < Math.floor(limit * 0.55)) boundary = limit;
    const count = Array.from(window.slice(0, boundary)).length;
    chunks.push(chars.slice(offset, offset + count).join(""));
    offset += count;
  }
  return chunks;
}

const GEMINI_TTS_STYLES = {
  neutral: "",
  happy: "Cheerful, upbeat, and friendly Burmese narration with a light smile.",
  sad: "Sad, tender, and emotionally restrained Burmese narration; convey sorrow without overacting.",
  angry: "Firm, angry, and forceful Burmese narration with controlled intensity.",
  fearful: "Fearful and anxious Burmese narration with a tense, cautious delivery.",
  excited: "Excited, energetic, and lively Burmese narration.",
  surprised: "Surprised and astonished Burmese narration, with natural emphasis.",
  serious: "Serious, composed, and authoritative Burmese documentary narration.",
  deep: "Use a slightly lower, fuller, resonant delivery while keeping Charon's same voice identity.",
  calm: "Calm, peaceful, smooth, and unhurried Burmese narration.",
  whispering: "Very soft, intimate, whispered Burmese narration; keep every word intelligible.",
  crying: "Tearful, emotionally affected Burmese narration, restrained and clear.",
  suspenseful: "Tense, suspenseful Burmese narration with deliberate pacing and anticipation.",
  mysterious: "Mysterious, hushed, and intriguing Burmese narration.",
  confident: "Confident, assertive, and assured Burmese narration.",
  sarcastic: "Dry, subtly sarcastic Burmese narration; avoid exaggerated comedy.",
  romantic: "Warm, gentle, affectionate Burmese narration.",
  disgusted: "Disapproving and disgusted Burmese narration with controlled aversion.",
  urgent: "Urgent, brisk, and pressing Burmese narration while keeping words clear.",
  dramatic: "Expressive, cinematic Burmese narration with controlled dramatic emphasis."
};

async function generateGeminiTtsChunk(text, tone, outputPath) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Gemini API Key မရှိပါ။ Railway Variables ထဲမှာ GEMINI_API_KEY ကို စစ်ပါ။");
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{
        text,
        ...(GEMINI_TTS_STYLES[tone] ? { speechMetadata: { style: GEMINI_TTS_STYLES[tone] } } : {})
      }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } } }
      }
    }),
    signal: AbortSignal.timeout(180000)
  });
  const payloadText = await response.text();
  let payload = {};
  try { payload = JSON.parse(payloadText); } catch {}
  if (!response.ok) {
    const detail = payload?.error?.message || payloadText.slice(0, 700);
    throw new Error("Gemini Charon TTS မအောင်မြင်ပါ (" + response.status + "): " + detail);
  }
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find(part => part?.inlineData?.data && /^audio\//i.test(part.inlineData.mimeType || ""));
  if (!audioPart) {
    const reason = payload?.candidates?.[0]?.finishReason || payload?.promptFeedback?.blockReason || "audio output missing";
    throw new Error("Gemini Charon မှ အသံဖိုင်မရရှိပါ။ အကြောင်းရင်း: " + reason);
  }
  const bytes = Buffer.from(audioPart.inlineData.data, "base64");
  if (bytes.length < 44 || bytes.subarray(0, 4).toString("ascii") !== "RIFF" || bytes.subarray(8, 12).toString("ascii") !== "WAVE") {
    throw new Error("Gemini Charon က WAV အသံဖိုင်ပုံစံ မမှန်ကန်သော data ပြန်ပေးခဲ့ပါတယ်။");
  }
  await writeFile(outputPath, bytes);
}

async function generateEdgeTtsChunk(text, voice, outputPath) {
  await new Promise((resolve, reject) => {
    const timeoutMs = Math.max(30000, Number(process.env.TTS_COMMAND_TIMEOUT_MS) || 120000);
    const child = spawn("python3", [path.join(ROOT, "server", "tts.py")], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "", settled = false, timedOut = false, killTimer;
    const timeout = setTimeout(() => {
      timedOut = true; child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutMs);
    const finish = error => {
      if (settled) return;
      settled = true; clearTimeout(timeout); clearTimeout(killTimer);
      if (error) reject(error); else resolve();
    };
    child.stderr.on("data", chunk => { stderr = appendTail(stderr, chunk, 16 * 1024); });
    child.on("error", finish);
    child.on("close", code => {
      if (timedOut) finish(new Error("Edge TTS timed out."));
      else if (code === 0) finish();
      else finish(new Error(stderr.slice(-2500) || "Edge TTS generation failed."));
    });
    child.stdin.on("error", finish);
    child.stdin.end(JSON.stringify({ text, voice, output: outputPath }));
  });
}

async function joinTtsChunks(files, outputPath, workDir) {
  const listPath = path.join(workDir, "concat.txt");
  const quote = value => value.replace(/'/g, "'\\''");
  await writeFile(listPath, files.map(file => "file '" + quote(file) + "'").join("\n") + "\n");
  await run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-codec:a", "libmp3lame", "-q:a", "2", outputPath], { timeoutMs: 10 * 60 * 1000 });
  if (!(await stat(outputPath)).size) throw new Error("Joined MP3 audio is empty.");
}

const TTS_TONE_TAGS = {
  neutral: "", happy: "[happy, cheerful delivery]", sad: "[sad]", angry: "[angry]",
  fearful: "[fearful, anxious delivery]", excited: "[excited]", surprised: "[surprised]",
  serious: "[serious, restrained delivery]", deep: "[low, deep voice]", calm: "[calm, peaceful delivery]",
  whispering: "[whispering]", crying: "[crying]", suspenseful: "[tense, suspenseful delivery]",
  mysterious: "[mysterious, hushed delivery]", confident: "[confident, assertive delivery]",
  sarcastic: "[sarcastic]", romantic: "[warm, affectionate delivery]", disgusted: "[disgusted]",
  urgent: "[urgent, hurried delivery]", dramatic: "[dramatic, expressive delivery]"
};
app.post("/api/tts", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const voice = typeof req.body?.voice === "string" ? req.body.voice : "my-MM-ThihaNeural";
  const requestedVoiceId = typeof req.body?.voiceId === "string" ? req.body.voiceId.trim() : "";
  const isGeminiVoice = voice === "gemini:charon";
  const isElevenLabsVoice = voice.startsWith("elevenlabs:");
  const elevenLabsVoiceId = isElevenLabsVoice ? requestedVoiceId : "";
  const tone = typeof req.body?.tone === "string" ? req.body.tone : "neutral";
  const toneTag = TTS_TONE_TAGS[tone];
  const speed = Number(req.body?.speed ?? 1);
  const volume = Number(req.body?.volume ?? 1);
  if (typeof toneTag !== "string") return res.status(400).json({ error: "Unsupported Voice Tone." });
  if (!Number.isFinite(speed) || speed < 0.75 || speed > 1.25) return res.status(400).json({ error: "Voice Speed သည် 0.75× မှ 1.25× အတွင်း ဖြစ်ရပါမယ်။" });
  if (!Number.isFinite(volume) || volume < 0.5 || volume > 1.5) return res.status(400).json({ error: "Voice Volume သည် 50% မှ 150% အတွင်း ဖြစ်ရပါမယ်။" });
  const voiceId = isElevenLabsVoice ? (elevenLabsVoiceId || voice.slice("elevenlabs:".length)) : "";
  const allowedVoices = new Set(["my-MM-ThihaNeural", "my-MM-NilarNeural", "it-IT-GiuseppeMultilingualNeural", "gemini:charon"]);
  if (!allowedVoices.has(voice) && !(isElevenLabsVoice && /^[A-Za-z0-9_-]{8,64}$/.test(voiceId))) return res.status(400).json({ error: "Unsupported narration voice." });
  if (!text) return res.status(400).json({ error: "Enter Burmese narration text first." });
  if (Array.from(text).length > 70000) return res.status(413).json({ error: "ဇာတ်ညွှန်းသည် ကာရိုက်တာ ၇၀,၀၀၀ ထက်ကျော်နေပါတယ်။" });
  if (!isElevenLabsVoice && !isGeminiVoice && tone !== "neutral") return res.status(400).json({ error: "Thiha / Giusepp Edge TTS တွင် Voice Tone ပြောင်းလဲမှု မရနိုင်ပါ။ Gemini Charon သို့မဟုတ် ElevenLabs ကိုရွေးပါ။" });
  if (isElevenLabsVoice && !getElevenLabsApiKey()) return res.status(503).json({ error: "ElevenLabs API key မထည့်ရသေးပါ။" });
  if (isGeminiVoice && !process.env.GEMINI_API_KEY) return res.status(503).json({ error: "Gemini API key မထည့်ရသေးပါ။ Railway Variables ထဲက GEMINI_API_KEY ကို စစ်ပါ။" });

  let speakerVoiceMap = {};
  try { speakerVoiceMap = validateSpeakerVoiceMap(req.body?.speakerVoiceMap); }
  catch (error) { return res.status(400).json({ error: error.message || "Invalid speaker voice mapping." }); }
  const hasSpeakerVoices = Object.keys(speakerVoiceMap).length > 0;
  if (hasSpeakerVoices && !["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(voice)) {
    return res.status(400).json({ error: "Speaker အလိုက် Thiha/Nilar ပြောင်းရန် Narration Voice ကို Edge TTS (Thiha သို့မဟုတ် Nilar) ရွေးပါ။" });
  }
  if (hasSpeakerVoices && tone !== "neutral") {
    return res.status(400).json({ error: "Speaker အလိုက် Thiha/Nilar အသုံးပြုရာတွင် Voice Tone ကို Neutral ထားပါ။" });
  }
  let speakerUnits = [];
  if (hasSpeakerVoices) {
    try {
      const lines = text.split(/\\r?\\n/u).map(line => line.trim()).filter(Boolean);
      speakerUnits = lines.flatMap(line => {
        const cue = parseSpeakerCue(line);
        if (!cue) throw new Error("Speaker mapping ဖွင့်ထားပါက စာကြောင်းတိုင်းကို ဇာတ်ကောင်နာမည်: စာသား ပုံစံဖြင့် ရေးပါ။");
        const selectedVoice = speakerVoiceMap[cue.speaker];
        if (!selectedVoice) throw new Error("ဇာတ်ကောင် " + cue.speaker + " အတွက် Thiha သို့မဟုတ် Nilar အသံ သတ်မှတ်ပေးပါ။");
        return splitTtsText(cue.text, 4500).map(part => ({ text: part, voice: selectedVoice, speaker: cue.speaker }));
      });
      if (!speakerUnits.length) throw new Error("Speaker အလိုက် အသံထုတ်ရန် စာကြောင်းများ ထည့်ပါ။");
    } catch (error) {
      return res.status(400).json({ error: error.message || "Invalid speaker-labelled narration." });
    }
  }
  const chunks = hasSpeakerVoices ? speakerUnits : splitTtsText(text, isElevenLabsVoice || isGeminiVoice ? 1800 : 4500).map(part => ({ text: part, voice }));
  const filename = randomUUID() + ".mp3";
  const outputPath = path.join(OUTPUT_DIR, filename);
  const workDir = path.join(OUTPUT_DIR, randomUUID());
  const rawOutputPath = path.join(workDir, "combined-raw.mp3");
  const chunkPaths = [];
  const job = {
    id: randomUUID(), type: "tts", status: "processing", progress: 0,
    stage: "starting", completedChunks: 0, totalChunks: chunks.length,
    createdAt: Date.now(), updatedAt: Date.now()
  };
  try {
    await saveJob(job);
  } catch (error) {
    return res.status(503).json({ error: "အသံထုတ်လုပ်မှု အခြေအနေကို သိမ်းဆည်းမရပါ။ " + (error.message || "") });
  }
  res.status(202).json({ jobId: job.id });

  const updateTtsJob = async (patch) => {
    Object.assign(job, patch, { updatedAt: Date.now() });
    await updateJob(job);
  };

  void enqueueProcessing(async () => {
    try {
      mkdirSync(workDir, { recursive: true });
      await updateTtsJob({ stage: "generating", progress: 2 });
      for (let index = 0; index < chunks.length; index++) {
        const unit = chunks[index];
        const chunkPath = path.join(workDir, "part-" + String(index + 1).padStart(4, "0") + (isGeminiVoice ? ".wav" : ".mp3"));
        if (isGeminiVoice) {
          await generateGeminiTtsChunk(unit.text, tone, chunkPath);
        } else if (isElevenLabsVoice) {
          const response = await fetch("https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_128", {
            method: "POST",
            headers: { "xi-api-key": getElevenLabsApiKey(), "Content-Type": "application/json", Accept: "audio/mpeg" },
            body: JSON.stringify({ inputs: [{ text: (toneTag ? toneTag + " " : "") + unit.text, voice_id: voiceId }], model_id: "eleven_v4", language_code: "my" })
          });
          if (!response.ok) {
            const body = await response.text();
            let parsed = {};
            try { parsed = JSON.parse(body); } catch {}
            throw new Error("ElevenLabs အပိုင်း " + (index + 1) + "/" + chunks.length + " မအောင်မြင်ပါ (" + response.status + "): " + (getElevenLabsErrorMessage(parsed) || body.slice(0, 350)));
          }
          const bytes = Buffer.from(await response.arrayBuffer());
          if (!bytes.length || (bytes.subarray(0, 3).toString("ascii") !== "ID3" && !(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) throw new Error("ElevenLabs audio အပိုင်း " + (index + 1) + " မမှန်ကန်ပါ။");
          await writeFile(chunkPath, bytes);
        } else {
          await generateEdgeTtsChunk(unit.text, unit.voice, chunkPath);
          if (!(await stat(chunkPath)).size) throw new Error("Edge TTS audio အပိုင်း " + (index + 1) + " ဗလာဖြစ်နေပါတယ်။");
        }
        chunkPaths.push(chunkPath);
        await updateTtsJob({ completedChunks: index + 1, progress: Math.min(82, 2 + Math.round(((index + 1) / chunks.length) * 80)), stage: "generating" });
        console.info("[tts] Generated chunk", index + 1, "of", chunks.length, "voice", unit.voice, unit.speaker ? "speaker " + unit.speaker : "");
      }

      await updateTtsJob({ stage: "joining", progress: 86 });
      if (isGeminiVoice) {
        if (chunkPaths.length === 1) {
          await run("ffmpeg", ["-y", "-i", chunkPaths[0], "-codec:a", "libmp3lame", "-q:a", "2", rawOutputPath], { timeoutMs: 10 * 60 * 1000 });
        } else {
          await joinTtsChunks(chunkPaths, rawOutputPath, workDir);
        }
      } else if (chunkPaths.length === 1) {
        await rename(chunkPaths[0], rawOutputPath);
      } else {
        await joinTtsChunks(chunkPaths, rawOutputPath, workDir);
      }
      if (!(await stat(rawOutputPath)).size) throw new Error("Combined narration audio is empty.");

      await updateTtsJob({ stage: "adjusting", progress: 92 });
      const filters = [];
      if (Math.abs(speed - 1) > 0.001) filters.push("atempo=" + speed.toFixed(2));
      if (Math.abs(volume - 1) > 0.001) filters.push("volume=" + volume.toFixed(2));
      const ffmpegArgs = ["-y", "-i", rawOutputPath];
      if (filters.length) ffmpegArgs.push("-filter:a", joinFilterChain(filters));
      ffmpegArgs.push("-codec:a", "libmp3lame", "-q:a", "2", outputPath);
      await run("ffmpeg", ffmpegArgs, { timeoutMs: 10 * 60 * 1000 });
      if (!(await stat(outputPath)).size) throw new Error("Adjusted narration audio is empty.");

      await updateTtsJob({ stage: "saving", progress: 97 });
      const info = await stat(outputPath);
      await persistGeneratedAsset(filename, "tts-audio", "audio/mpeg");
      await updateTtsJob({
        status: "completed", stage: "completed", progress: 100,
        audio: { filename, voice: hasSpeakerVoices ? "speaker-mixed" : voice, speakerVoices: hasSpeakerVoices ? [...new Set(speakerUnits.map(unit => unit.voice))] : [], size: info.size, url: "/media/" + filename, chunks: chunks.length, speed, volume }
      });
      console.info("[tts] Completed job", job.id, "voice", voice, "chunks", chunks.length, "speed", speed, "volume", volume);
    } catch (error) {
      await unlink(outputPath).catch(() => {});
      console.error("[tts] Chunked generation failed", error.message || error);
      await updateTtsJob({ status: "failed", stage: "failed", error: error.message || "Could not generate selected voice audio." }).catch(updateError => console.error("[tts] Could not save failed job state", updateError.message || updateError));
    } finally {
      const { rm } = await import("node:fs/promises");
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }, (hasSpeakerVoices ? "speaker-mixed Thiha/Nilar" : "chunked " + voice) + " TTS").catch(async error => {
    await updateTtsJob({ status: "failed", stage: "failed", error: error.message || "Could not queue voice generation." }).catch(() => {});
  });
});
app.get("/api/extraction/status", (_req, res) => {
  const translation = translationProviders();
  res.set("Cache-Control", "no-store").json({
    configured: Boolean(process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY),
    provider: [process.env.GROQ_API_KEY ? "Groq" : "", process.env.GEMINI_API_KEY ? "Gemini" : ""].filter(Boolean).join(" / "),
    ocr: { model: process.env.GROQ_OCR_MODEL || "qwen/qwen3.8-27b", engine: process.env.GROQ_API_KEY ? "Groq Vision OCR" : "Not configured" },
    asr: { model: process.env.GROQ_ASR_MODEL || "whisper-large-v3", engine: process.env.GROQ_API_KEY ? "Groq Whisper ASR" : "Not configured" },
    translation: { model: translation.map(item => item.model).join(" / ") || null, engine: translation.map(item => item.name).join(" -> ") || "Not configured" }
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "cinema-vault-video-api",
    ffmpeg: true,
    edgeTtsVoice: "my-MM-ThihaNeural",
    maxUploadBytes: MAX_UPLOAD_BYTES,
    catalogStorage: hasRemoteCatalog ? "supabase" : "temporary-local",
    uploadStorage: hasRemoteCatalog ? "supabase-storage" : "local-filesystem"
  });
});

app.post("/api/recap-assets", (req, res) => {
  recapAssetUpload.fields([{ name: "narrationAudio", maxCount: 10 }, { name: "logo", maxCount: 1 }])(req, res, error => {
    if (error) return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.message || "Recap asset upload failed." });
    const audioFiles = req.files?.narrationAudio || [];
    const logoFiles = req.files?.logo || [];
    if (!audioFiles.length && !logoFiles.length) return res.status(400).json({ error: "Choose narration audio or a logo first." });
    const audioExtensions = new Set([".mp3", ".wav", ".m4a", ".aac"]);
    const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp"]);
    const invalid = [...audioFiles.map(file => ({ file, allowed: audioExtensions, label: "audio" })), ...logoFiles.map(file => ({ file, allowed: imageExtensions, label: "logo" }))].find(item => !item.allowed.has(path.extname(item.file.originalname).toLowerCase()));
    if (invalid) {
      for (const file of [...audioFiles, ...logoFiles]) unlink(file.path).catch(() => {});
      return res.status(400).json({ error: "Unsupported " + invalid.label + " file format." });
    }
    const store = (file, kind) => {
      const id = randomUUID();
      recapAssets.set(id, { id, kind, path: file.path, filename: file.originalname });
      return { id, filename: file.originalname, size: file.size };
    };
    res.status(201).json({ audioAssets: audioFiles.map(file => store(file, "audio")), logoAsset: logoFiles[0] ? store(logoFiles[0], "logo") : null });
  });
});

app.post("/api/upload", (req, res) => {
  upload.single("video")(req, res, async error => {
    if (error) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({ error: error.message || "Video upload failed." });
    }
    if (!req.file) return res.status(400).json({ error: "Choose a video file first." });
    try {
      const metadata = await probe(req.file.path);
      if (metadata.duration > 10 * 60) {
        await unlink(req.file.path).catch(() => {});
        return res.status(413).json({ error: "ဗီဒီယိုအရှည်သည် ၁၀ မိနစ်ထက် မကျော်ရပါ။" });
      }
      const id = randomUUID();
      const storedName = hasRemoteCatalog ? id + path.extname(req.file.originalname).toLowerCase() : req.file.filename;
      const objectPath = storedName;
      const record = { id, filename: req.file.originalname, storedName, objectPath, path: req.file.path, ...metadata, uploadedAt: Date.now() };
      try {
        if (hasRemoteCatalog) {
          const stored = await persistSourceVideoAsset(req.file.path, storedName, req.file.mimetype || "application/octet-stream");
          record.objectPath = stored.objectPath;
        }
        videos.set(id, record);
        await persistVideoIndex();
      } catch (indexError) {
        videos.delete(id);
        if (hasRemoteCatalog) {
          await deleteSourceVideoAsset(record.objectPath, storedName).catch(cleanupError => console.error("Source video storage cleanup failed:", cleanupError.message || cleanupError));
        }
        await unlink(req.file.path).catch(() => {});
        return res.status(500).json({ error: "Video could not be saved to permanent storage: " + (indexError.message || "storage error") });
      }
      record.storedName = storedName;
      return res.status(201).json({ video: { id, filename: record.filename, duration: record.duration, size: record.size, format: record.format } });
    } catch (probeError) {
      await unlink(req.file.path).catch(() => {});
      return res.status(422).json({ error: probeError.message || "Uploaded file is not a readable video." });
    }
  });
});


app.post("/api/videos/:videoId/ocr", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  const interval = Number(req.body?.intervalSeconds ?? 1);
  if (!Number.isFinite(interval) || interval < 0.5 || interval > 10) return res.status(400).json({ error: "OCR sampling interval must be between 0.5 and 10 seconds." });
  try {
    await ensureVideoAvailable(video);
    const job = { id: randomUUID(), videoId: video.id, task: "ocr", status: "processing", progress: 0, stage: "queued", processedFrames: 0, totalFrames: 0, createdAt: Date.now() };
    await saveJob(job);
    res.status(202).json({ job: { id: job.id, status: job.status, progress: 0, task: "ocr" } });
    void enqueueProcessing(async () => {
      try {
        job.stage = "extracting-frames"; job.progress = 2; await updateJob(job);
        let lastProgressPersistAt = Date.now();
        const result = await extractClearSubtitleText(video.path, interval, async update => {
          Object.assign(job, update);
          // Keep in-memory progress current for the 1-second UI poll, but avoid
          // a Supabase PATCH for every OCR frame. Persist at most once per second
          // and always persist the final 100% update.
          const isComplete = update.progress >= 100 || update.stage === "completed";
          if (isComplete || Date.now() - lastProgressPersistAt >= 1200) {
            await updateJob(job);
            lastProgressPersistAt = Date.now();
          }
        });
        job.extraction = { engine: result.engine || "OpenAI Vision OCR", languages: ["auto"], ...result };
        job.status = "completed"; job.stage = "completed"; job.progress = 100; job.completedAt = Date.now(); await updateJob(job);
      } catch (error) {
        job.status = "failed"; job.error = /OPENAI_API_KEY is required/i.test(error.message || "") ? "OPENAI_API_KEY is not configured for OpenAI Vision OCR." : (error.message || "Subtitle OCR failed.");
        job.failedAt = Date.now(); await updateJob(job).catch(e => console.error("[OCR] Failed to persist job error:", e.message || e));
      }
    }, "OpenAI Vision OCR subtitle extraction");
  } catch (error) { return res.status(503).json({ error: error.message || "Could not start OCR." }); }
});


app.post("/api/videos/:videoId/asr", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  try {
    await ensureVideoAvailable(video);
    const jobId = randomUUID();
    const job = { id: jobId, videoId: video.id, status: "processing", progress: 0, stage: "queued", completedClips: 0, totalClips: 1, clips: [], task: "asr", createdAt: Date.now() };
    await saveJob(job);
    res.status(202).json({ job: { id: jobId, status: job.status, progress: 0, task: "asr" } });
    void enqueueProcessing(async () => {
      try {
        console.info("[ASR] Background job started:", jobId);
        job.stage = "extracting-audio"; job.progress = 2; await updateJob(job);
        const transcription = await transcribeClearSpeech(video.path, async update => { Object.assign(job, update); await updateJob(job); });
        job.transcription = transcription;
        job.progress = 100;
        job.status = "completed";
        job.completedAt = Date.now();
        await updateJob(job);
        console.info("[ASR] Background job completed:", jobId, "raw:", transcription.rawSegmentCount, "candidates:", transcription.candidateSegments, "verified:", transcription.acceptedSegments, "review:", transcription.reviewSegments, "fallback:", transcription.fallbackUsed);
      } catch (error) {
        const message = error.message || "Speech transcription failed.";
        const missingKey = /OPENAI_API_KEY is required/i.test(message);
        job.status = "failed";
        job.error = missingKey ? "OPENAI_API_KEY is not configured for OpenAI speech transcription." : message;
        job.failedAt = Date.now();
        await updateJob(job).catch(saveError => console.error("[ASR] Could not save failed job:", saveError.message || saveError));
        console.error("[ASR] Background job failed:", jobId, message);
      }
    });
  } catch (error) {
    return res.status(503).json({ error: error.message || "Could not start speech transcription." });
  }
});


app.post("/api/videos/:videoId/speaker-detection", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  try {
    await ensureVideoAvailable(video);
    const narrationText = typeof req.body?.narrationText === "string" ? req.body.narrationText.trim() : "";
    if (!narrationText) return res.status(400).json({ error: "Auto Speaker Detection မလုပ်မီ Storytelling မြန်မာစာသားကို ထည့်ပါ။" });
    const result = await detectSpeakerGenders(video.path, narrationText);
    return res.json(result);
  } catch (error) {
    return res.status(503).json({ error: error.message || "Auto Speaker Detection မအောင်မြင်ပါ။" });
  }
});

app.post("/api/videos/:videoId/split", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  try { await ensureVideoAvailable(video); }
  catch (error) { return res.status(503).json({ error: error.message || "Source video could not be restored." }); }
  const minutes = Number(req.body?.splitMinutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10) return res.status(400).json({ error: "Split length must be between 1 and 10 minutes." });
  const jobId = randomUUID();
  const clipSeconds = minutes * 60;
  const count = Math.ceil(video.duration / clipSeconds);
  const job = { id: jobId, videoId: video.id, status: "processing", progress: 0, completedClips: 0, totalClips: count, splitMinutes: minutes, clips: [], createdAt: Date.now() };
  try { await saveJob(job); } catch (error) { return res.status(503).json({ error: error.message || "Could not save processing job." }); }
  res.status(202).json({ job: { id: jobId, status: job.status, totalClips: job.totalClips, progress: 0 } });

  const generatedFilenames = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const start = index * clipSeconds;
      const duration = Math.min(clipSeconds, video.duration - start);
      if (duration <= 0) continue;
      const filename = jobId + "-part-" + String(index + 1).padStart(3, "0") + ".mp4";
      const outputPath = path.join(OUTPUT_DIR, filename);
      console.info("[recap-export] Encoding source segment", jobId, index + 1);
      await enqueueProcessing(() => run("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-filter_threads", "0", "-threads", "0",
        "-ss", String(start), "-i", video.path, "-t", String(duration),
        "-map", "0:v:0?", "-map", "0:a:0?", "-sn",
        "-c:v", "libx264", "-preset", "ultrafast", "-threads", "0", "-crf", "23",
        "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
        outputPath
      ]));
      const fileInfo = await stat(outputPath);
      generatedFilenames.push(filename);
      await persistGeneratedAsset(filename, "generated-clips", "video/mp4");
      job.clips.push({ index: index + 1, filename, duration, size: fileInfo.size, url: "/media/" + filename });
      job.completedClips = index + 1;
      job.progress = Math.round(((index + 1) / count) * 100);
      await updateJob(job);
    }
    job.status = "completed";
    job.completedAt = Date.now();
    await updateJob(job);
  } catch (error) {
    job.status = "failed";
    job.error = error.message || "FFmpeg processing failed.";
    job.failedAt = Date.now();
    await Promise.all(generatedFilenames.map(async filename => {
      await unlink(path.join(OUTPUT_DIR, filename)).catch(() => {});
      await deleteGeneratedAsset(filename, "generated-clips").catch(cleanupError => console.error("Generated clip cleanup failed:", cleanupError.message || cleanupError));
    }));
    job.clips = [];
    job.progress = 0;
    await updateJob(job).catch(saveError => console.error("Could not persist failed split job:", saveError.message || saveError));
  }
});

app.post("/api/videos/:videoId/timeline-export", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  try { await ensureVideoAvailable(video); }
  catch (error) { return res.status(503).json({ error: error.message || "Source video could not be restored." }); }
  const requested = req.body?.segments;
  if (!Array.isArray(requested) || requested.length < 1 || requested.length > 40) {
    return res.status(400).json({ error: "Add between 1 and 40 timeline clips before exporting." });
  }
  const segments = requested.map(item => ({ start: Number(item?.start), end: Number(item?.end) }));
  if (segments.some(item => !Number.isFinite(item.start) || !Number.isFinite(item.end) || item.start < 0 || item.end <= item.start || item.end > video.duration)) {
    return res.status(400).json({ error: "Each clip must have a valid start and end time within the source video." });
  }
  const totalDuration = segments.reduce((sum, item) => sum + item.end - item.start, 0);
  if (totalDuration > 3600) return res.status(413).json({ error: "A single timeline export is limited to 60 minutes." });

  const jobId = randomUUID();
  const job = { id: jobId, videoId: video.id, status: "processing", progress: 0, completedClips: 0, totalClips: 1, clips: [], createdAt: Date.now(), task: "timeline-export" };
  try { await saveJob(job); } catch (error) { return res.status(503).json({ error: error.message || "Could not save timeline job." }); }
  res.status(202).json({ job: { id: jobId, status: job.status, totalClips: 1, progress: 0 } });

  const segmentPaths = [];
  const listPath = path.join(OUTPUT_DIR, jobId + "-concat.txt");
  const outputFilename = jobId + "-timeline.mp4";
  const outputPath = path.join(OUTPUT_DIR, outputFilename);
  try {
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index];
      const filename = jobId + "-segment-" + String(index + 1).padStart(3, "0") + ".mp4";
      const segmentPath = path.join(OUTPUT_DIR, filename);
      segmentPaths.push(segmentPath);
      await enqueueProcessing(() => run("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-filter_threads", "0", "-threads", "0",
        "-ss", String(segment.start), "-i", video.path, "-t", String(segment.end - segment.start),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-c:v", "libx264", "-preset", "ultrafast", "-threads", "0", "-crf", "23",
        "-c:a", "aac", "-b:a", "128k", "-avoid_negative_ts", "make_zero",
        "-movflags", "+faststart", segmentPath
      ]));
      job.completedClips = index + 1;
      job.progress = Math.round(((index + 1) / (segments.length + 1)) * 90);
      await updateJob(job);
    }
    const concatList = segmentPaths.map(file => "file '" + file.replace(/'/g, "'\\''") + "'").join("\n") + "\n";
    await writeFile(listPath, concatList, "utf8");
    await enqueueProcessing(() => run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-f", "concat", "-safe", "0", "-i", listPath,
      "-c", "copy", "-movflags", "+faststart", outputPath
    ]));
    const info = await stat(outputPath);
    await enqueueProcessing(() => persistGeneratedAsset(outputFilename, "generated-clips", "video/mp4"));
    job.clips = [{ index: 1, filename: outputFilename, duration: totalDuration, size: info.size, url: "/media/" + outputFilename }];
    job.completedClips = 1;
    job.progress = 100;
    job.status = "completed";
    job.completedAt = Date.now();
    await updateJob(job);
  } catch (error) {
    job.status = "failed";
    job.error = error.message || "Timeline export failed.";
    job.failedAt = Date.now();
    await unlink(outputPath).catch(() => {});
    await deleteGeneratedAsset(outputFilename, "generated-clips").catch(cleanupError => console.error("Timeline export cleanup failed:", cleanupError.message || cleanupError));
    job.clips = [];
    job.progress = 0;
    await updateJob(job).catch(saveError => console.error("Could not persist failed timeline job:", saveError.message || saveError));
  } finally {
    await Promise.all([...segmentPaths, listPath].map(file => unlink(file).catch(() => {})));
  }
});



app.post("/api/videos/:videoId/recap-export", async (req, res) => {
  const video = videos.get(req.params.videoId);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  const narrationText = typeof req.body?.narrationText === "string" ? normalizeBurmeseSubtitleText(req.body.narrationText).trim() : "";
  const requested = Array.isArray(req.body?.segments) && req.body.segments.length
    ? req.body.segments
    : [{ start: 0, end: video.duration }];
  const suppliedCues = req.body?.subtitles;
  const autoSceneSync = req.body?.autoSceneSync === true;
  const precisionAudioSync = req.body?.precisionAudioSync === true;
  const voiceTone = typeof req.body?.voiceTone === "string" ? req.body.voiceTone : "neutral";
  let speakerVoiceMap = {};
  try { speakerVoiceMap = validateSpeakerVoiceMap(req.body?.speakerVoiceMap); }
  catch (error) { return res.status(400).json({ error: error.message || "Invalid speaker voice mapping." }); }
  const autoSpeakerSegments = Array.isArray(req.body?.autoSpeakerSegments)
    ? req.body.autoSpeakerSegments.slice(0, 5000).map(item => ({
        startMs: Number(item?.startMs), endMs: Number(item?.endMs),
        voice: ["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(item?.voice) ? item.voice : null,
        confidence: Math.max(0, Math.min(1, Number(item?.confidence) || 0))
      })).filter(item => Number.isFinite(item.startMs) && Number.isFinite(item.endMs) && item.endMs > item.startMs)
    : [];
  const hasNarrationSpeakerAlignment = Array.isArray(req.body?.autoSpeakerCueVoices);
  const autoSpeakerCueVoices = hasNarrationSpeakerAlignment
    ? req.body.autoSpeakerCueVoices.slice(0, 200).map(item => ({
        cueIndex: Number(item?.cueIndex),
        voice: ["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(item?.voice) ? item.voice : null,
        confidence: Math.max(0, Math.min(1, Number(item?.confidence) || 0))
      })).filter(item => Number.isInteger(item.cueIndex) && item.cueIndex >= 0 && item.voice && item.confidence >= 0.75)
    : [];
  const audioAssetIds = Array.isArray(req.body?.audioAssetIds) ? req.body.audioAssetIds.slice(0, 10) : [];
  const audioAssets = audioAssetIds.map(id => recapAssets.get(id));
  const requestedAudioTracks = Array.isArray(req.body?.audioAssetTracks) ? req.body.audioAssetTracks.slice(0, 10) : [];
  const audioTrackSettings = audioAssetIds.map((_, index) => {
    const item = requestedAudioTracks[index] || {};
    const rawStart = item.startSeconds;
    const startSeconds = rawStart === null || rawStart === undefined || rawStart === "" ? null : Number(rawStart);
    const trackVolume = Number(item.volume ?? 1);
    const kind = ["narration", "bgm", "sfx"].includes(item.kind) ? item.kind : "narration";
    return { startSeconds, volume: trackVolume, kind };
  });
  const narrationAudioAssets = audioAssets.filter((_, index) => audioTrackSettings[index]?.kind === "narration");
  const narrationTrackSettings = audioTrackSettings.filter(item => item.kind === "narration");
  const logoAssetId = typeof req.body?.logoAssetId === "string" ? req.body.logoAssetId : "";
  const logoAsset = logoAssetId ? recapAssets.get(logoAssetId) : null;
  const logoWidth = Math.max(5, Math.min(60, Number(req.body?.logoWidth ?? 22)));
  const logoX = Math.max(0, Math.min(100 - logoWidth, Number(req.body?.logoX ?? 50)));
  const logoY = Math.max(0, Math.min(70, Number(req.body?.logoY ?? 12)));
  const voice = typeof req.body?.voice === "string" ? req.body.voice : "my-MM-ThihaNeural";
  if ((autoSpeakerSegments.length || hasNarrationSpeakerAlignment) && !["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(voice)) {
    return res.status(400).json({ error: "Auto Speaker Detection အတွက် Thiha သို့မဟုတ် Nilar ကို Default Voice အဖြစ်ရွေးပါ။" });
  }
  const requestedVoiceId = typeof req.body?.voiceId === "string" ? req.body.voiceId.trim() : "";
  const isGeminiVoice = voice === "gemini:charon";
  const isElevenLabsVoice = voice.startsWith("elevenlabs:");
  const elevenLabsVoiceId = isElevenLabsVoice ? requestedVoiceId : "";
  const speed = Number(req.body?.speed ?? 1);
  const volume = Number(req.body?.volume ?? 1);
  // Always mute the uploaded movie audio in recap exports. Narration, BGM and SFX are mixed separately below.
  const sourceAudioVolume = 0;
  const aspectRatio = ["9:16", "16:9", "1:1"].includes(req.body?.aspectRatio) ? req.body.aspectRatio : "9:16";
  const outputSize = Number(req.body?.outputSize ?? 720);
  const subtitleSizeLevel = req.body?.subtitleSizeLevel === "2L" ? "2L" : "1L";
  const subtitleFont = getSubtitleFontFamily(req.body?.subtitleFont);
  const subtitleEnabled = req.body?.subtitleEnabled !== false;
  const subtitleFontSize = getSubtitleFontSize(req.body?.subtitleFontSize ?? 22, subtitleSizeLevel);
  const subtitlePosition = Math.max(2, Math.min(40, Number(req.body?.subtitlePosition ?? 8)));
  const safeHexColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value).toUpperCase() : fallback;
  const toAssColor = value => {
    const hex = safeHexColor(value, "#FFFFFF").slice(1);
    return "&H00" + hex.slice(4, 6) + hex.slice(2, 4) + hex.slice(0, 2);
  };
  const subtitleColor = toAssColor(req.body?.subtitleColor);
  const subtitleOutlineColor = toAssColor(req.body?.subtitleOutlineColor || "#000000");
  const subtitleOutlineWidth = Math.max(0, Math.min(6, Number(req.body?.subtitleOutlineWidth ?? 2)));
  const subtitleShadow = Math.max(0, Math.min(6, Number(req.body?.subtitleShadow ?? 1)));
  const subtitleBold = req.body?.subtitleBold !== false;
  const subtitleBackgroundEnabled = req.body?.subtitleBackgroundEnabled === true;
  const subtitleBackgroundColorHex = safeHexColor(req.body?.subtitleBackgroundColor, "#000000").slice(1);
  const subtitleBackgroundOpacity = Math.max(0, Math.min(100, Number(req.body?.subtitleBackgroundOpacity ?? 65)));
  const subtitleBackgroundAlpha = Math.round((100 - subtitleBackgroundOpacity) * 2.55).toString(16).padStart(2, "0").toUpperCase();
  const subtitleBackColor = "&H" + subtitleBackgroundAlpha + subtitleBackgroundColorHex.slice(4, 6) + subtitleBackgroundColorHex.slice(2, 4) + subtitleBackgroundColorHex.slice(0, 2);
  const subtitlePreviewWidth = Math.max(120, Math.min(2000, Number(req.body?.subtitlePreviewWidth ?? 560)));
  const watermark = typeof req.body?.watermark === "string" ? req.body.watermark.slice(0, 80).trim() : "";
  const watermarkSize = Math.max(10, Math.min(48, Math.round(Number(req.body?.watermarkSize ?? 22))));
  const watermarkX = Math.max(3, Math.min(97, Number(req.body?.watermarkX ?? 50)));
  const watermarkY = Math.max(3, Math.min(97, Number(req.body?.watermarkY ?? 12)));
  const requestedMasks = Array.isArray(req.body?.blurMasks) ? req.body.blurMasks.slice(0, 8) : [];
  const blurMasks = requestedMasks.map(mask => ({ x: Math.max(0, Math.min(97, Number(mask?.x) || 0)), y: Math.max(0, Math.min(97, Number(mask?.y) || 0)), width: Math.max(3, Math.min(100, Number(mask?.width) || 3)), height: Math.max(3, Math.min(100, Number(mask?.height) || 3)) }));
  const allowedRecapVoices = new Set(["my-MM-ThihaNeural", "my-MM-NilarNeural", "it-IT-GiuseppeMultilingualNeural", "gemini:charon"]);
  const allowedTones = new Set(["neutral", "happy", "sad", "angry", "fearful", "excited", "surprised", "serious", "deep", "calm", "whispering", "crying", "suspenseful", "mysterious", "confident", "sarcastic", "romantic", "disgusted", "urgent", "dramatic"]);
  if (!allowedTones.has(voiceTone)) return res.status(400).json({ error: "Unsupported Voice Tone." });
  if (audioAssetIds.length > 10 || audioAssets.some(asset => !asset || asset.kind !== "audio")) return res.status(400).json({ error: "Narration audio upload expired or invalid. Upload the audio files again." });
  if (audioTrackSettings.some(item => (item.startSeconds !== null && (!Number.isFinite(item.startSeconds) || item.startSeconds < 0 || item.startSeconds > 3600)) || !Number.isFinite(item.volume) || item.volume < 0 || item.volume > 2 || !["narration", "bgm", "sfx"].includes(item.kind))) return res.status(400).json({ error: "Audio track start time must be 0–3600 seconds and track volume 0–200%." });
  if (logoAssetId && (!logoAsset || logoAsset.kind !== "logo")) return res.status(400).json({ error: "Logo upload expired or invalid. Upload the logo again." });
  if (!allowedRecapVoices.has(voice) && !(isElevenLabsVoice && /^[A-Za-z0-9_-]{8,64}$/.test(elevenLabsVoiceId))) return res.status(400).json({ error: "Unsupported narration voice for recap export." });
  if (Object.keys(speakerVoiceMap).length && (isGeminiVoice || isElevenLabsVoice || !["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(voice))) return res.status(400).json({ error: "Speaker-based Thiha/Nilar switching requires Edge TTS as the selected voice." });
  if (isElevenLabsVoice && !getElevenLabsApiKey()) return res.status(503).json({ error: "ElevenLabs API key မထည့်ရသေးပါ။" });
  if (isGeminiVoice && !process.env.GEMINI_API_KEY) return res.status(503).json({ error: "Gemini API key မထည့်ရသေးပါ။" });
  if (isElevenLabsVoice && !getElevenLabsApiKey()) return res.status(503).json({ error: "ElevenLabs API key မထည့်ရသေးပါ။" });
  if (isGeminiVoice && !process.env.GEMINI_API_KEY) return res.status(503).json({ error: "Gemini API key မထည့်ရသေးပါ။" });
  if (!Number.isFinite(speed) || speed < 0.75 || speed > 1.25) return res.status(400).json({ error: "Voice Speed သည် 0.75× မှ 1.25× အတွင်း ဖြစ်ရပါမယ်။" });
  if (!Number.isFinite(volume) || volume < 0.5 || volume > 1.5) return res.status(400).json({ error: "Voice Volume သည် 50% မှ 150% အတွင်း ဖြစ်ရပါမယ်။" });
  if (!Number.isFinite(sourceAudioVolume) || sourceAudioVolume < 0 || sourceAudioVolume > 1) return res.status(400).json({ error: "Original movie audio volume must be between 0% and 100%." });
  if (![720, 1080].includes(outputSize)) return res.status(400).json({ error: "Output Size သည် 720p သို့မဟုတ် 1080p ဖြစ်ရပါမယ်။" });
  const canonicalNarrationCues = splitNarrationIntoCues(narrationText);
  const suppliedCueList = Array.isArray(suppliedCues) ? suppliedCues : [];
  const suppliedTextMatches = suppliedCueList.length === canonicalNarrationCues.length &&
    canonicalNarrationCues.every((cue, index) =>
      typeof suppliedCueList[index]?.text === "string" &&
      normalizeBurmeseSubtitleText(suppliedCueList[index].text).trim() === cue.text
    );
  // Always render the narration's exact wording. Imported cue text is never
  // trusted; matching SRT/VTT may contribute timestamps only.
  const cues = suppliedTextMatches
    ? canonicalNarrationCues.map((cue, index) => ({
        ...cue,
        startMs: Number(suppliedCueList[index]?.startMs),
        endMs: Number(suppliedCueList[index]?.endMs)
      }))
    : canonicalNarrationCues;
  if (!narrationText) return res.status(400).json({ error: "Add the Burmese narration script before exporting." });
  if (narrationText.length > 70000) return res.status(413).json({ error: "Narration script is limited to 70,000 characters per export." });
  const segments = Array.isArray(requested) && requested.length ? requested.map(item => ({ start: Number(item?.start), end: Number(item?.end) })) : [{ start: 0, end: video.duration }];
  if (segments.length !== 1 || segments.some(item => !Number.isFinite(item.start) || !Number.isFinite(item.end))) return res.status(400).json({ error: "Recap export uses the complete uploaded video; clip editing is not supported here." });
  if (segments.some(item => !Number.isFinite(item.start) || !Number.isFinite(item.end) || item.start < 0 || item.end <= item.start || item.end > video.duration)) {
    return res.status(400).json({ error: "Each clip must have a valid start and end time within the source video." });
  }
  if (!Array.isArray(cues) || cues.length < 1 || cues.length > 200) return res.status(400).json({ error: "The full narration could not be split into 1–200 speech lines. Shorten the script or split it into complete sentences." });
  const subtitles = cues.map((cue, index) => {
    const rawText = typeof cue?.text === "string" ? normalizeBurmeseSubtitleText(cue.text).replace(/\r?\n/g, " ").trim() : "";
    const parsedSpeaker = parseSpeakerCue(rawText);
    return {
      id: index + 1,
      text: parsedSpeaker ? parsedSpeaker.text : rawText,
      speechText: parsedSpeaker ? parsedSpeaker.text : rawText,
      speaker: parsedSpeaker?.speaker || "",
      startMs: Number(cue?.startMs),
      endMs: Number(cue?.endMs)
    };
  });
  // SRT/VTT imports carry source-video timestamps. Preserve those timestamps
  // instead of rebuilding every caption/audio cue from narration character count.
  const hasTimedSubtitleCues = subtitles.every(cue =>
    Number.isFinite(cue.startMs) && Number.isFinite(cue.endMs) &&
    cue.startMs >= 0 && cue.endMs > cue.startMs
  );
  if (subtitles.some(cue => !cue.text || cue.text.length > 500)) {
    return res.status(400).json({ error: "Every Burmese subtitle line must contain readable text (maximum 500 characters)." });
  }
  const normalizeSpeechText = value => String(value || "").normalize("NFC").replace(/[\s\p{P}\p{S}]/gu, "");
  const scriptText = normalizeSpeechText(stripSpeakerLabels(narrationText));
  if (subtitles.some(cue => cue.speaker && !speakerVoiceMap[cue.speaker])) return res.status(400).json({ error: "ဇာတ်ကောင် " + subtitles.find(cue => cue.speaker && !speakerVoiceMap[cue.speaker]).speaker + " အတွက် Thiha သို့မဟုတ် Nilar အသံကို သတ်မှတ်ပေးပါ။" });
  const captionText = normalizeSpeechText(subtitles.map(cue => cue.text).join(""));
  // Narration and on-screen subtitles are separate user-controlled tracks.
  // Do not reject MP4 export merely because their wording differs. The current
  // cue-level TTS pipeline continues to synthesize the supplied subtitle cues.
  // Keep a diagnostic for troubleshooting without blocking the user's render.
  if (!scriptText || scriptText !== captionText) {
    console.warn("[recap-export] Narration/subtitle wording differs; continuing export with supplied subtitle cues.", {
      narrationCharacters: Array.from(scriptText).length,
      subtitleCharacters: Array.from(captionText).length,
      subtitleCues: subtitles.length
    });
  }
  const totalDuration = segments.reduce((sum, item) => sum + item.end - item.start, 0);
  if (hasTimedSubtitleCues) {
    let previousStartMs = -1;
    for (const cue of subtitles) {
      if (cue.startMs < previousStartMs || cue.endMs > totalDuration * 1000 + 50) {
        return res.status(400).json({ error: "SRT အချိန်တံဆိပ်များသည် ဗီဒီယိုအချိန်အတွင်း အစဉ်လိုက်ရှိရပါမယ်။ SRT ကို ပြန်စစ်ပြီး Import လုပ်ပါ။" });
      }
      previousStartMs = cue.startMs;
    }
  }
  if (totalDuration > 3600) return res.status(413).json({ error: "A single recap export is limited to 60 minutes." });
  try { await ensureVideoAvailable(video); }
  catch (error) { return res.status(503).json({ error: error.message || "Source video could not be restored." }); }

  const jobId = randomUUID();
  const job = { id: jobId, videoId: video.id, status: "processing", progress: 0, completedClips: 0, totalClips: subtitles.length + 2, clips: [], createdAt: Date.now(), task: "recap-export" };
  console.info("[recap-export] Accepted speech-aligned job", jobId, "video", video.id, "script chars", Array.from(narrationText).length, "subtitle cues", subtitles.length, "cue chars", subtitles.reduce((sum, cue) => sum + Array.from(cue.text).length, 0), "cue source", Array.isArray(suppliedCues) && suppliedCues.length ? "provided subtitles" : "auto-split full narration");
  try { await saveJob(job); } catch (error) { return res.status(503).json({ error: error.message || "Could not save recap job." }); }
  res.status(202).json({ job: { id: jobId, status: job.status, totalClips: job.totalClips, progress: 0 } });

  const tempFiles = [...audioAssets.map(asset => asset.path), ...(logoAsset ? [logoAsset.path] : [])];
  const outputFilename = jobId + "-recap.mp4";
  const outputPath = path.join(OUTPUT_DIR, outputFilename);
  const subtitlePath = path.join(OUTPUT_DIR, jobId + "-burmese.srt");
  const subtitleAssPath = path.join(OUTPUT_DIR, jobId + "-burmese.ass");
  const narrationConcatPath = path.join(OUTPUT_DIR, jobId + "-thiha-concat.txt");
  const narrationPath = path.join(OUTPUT_DIR, jobId + "-thiha.wav");
  try {
    const audioCuePaths = [];
    const alignedSubtitles = [];
    let narrationOffsetMs = 0;
    let narrationDuration = 0;
    let perCueAudioTracks = false;
    const toneFilters = {
      neutral: [], happy: ["asetrate=25200", "aresample=24000", "atempo=0.9524", "highpass=f=120"],
      sad: ["asetrate=23040", "aresample=24000", "atempo=1.0417", "lowpass=f=5200"],
      angry: ["equalizer=f=160:t=q:w=1:g=3", "acompressor=threshold=0.08:ratio=3:attack=10:release=100"],
      fearful: ["asetrate=25680", "aresample=24000", "atempo=0.9346", "highpass=f=180"],
      excited: ["highpass=f=120", "equalizer=f=3000:t=q:w=1:g=2", "acompressor=threshold=0.12:ratio=2"],
      surprised: ["asetrate=26400", "aresample=24000", "atempo=0.9091", "equalizer=f=3000:t=q:w=1:g=2"],
      serious: ["lowpass=f=7000", "acompressor=threshold=0.1:ratio=2"],
      deep: ["asetrate=21600", "aresample=24000", "atempo=1.1111", "equalizer=f=120:t=q:w=1:g=2"],
      calm: ["lowpass=f=6500", "acompressor=threshold=0.12:ratio=1.5"],
      whispering: ["lowpass=f=4500", "volume=0.72"],
      crying: ["asetrate=23520", "aresample=24000", "atempo=1.0204", "lowpass=f=5400"],
      suspenseful: ["asetrate=23280", "aresample=24000", "atempo=1.0309", "lowpass=f=5000"],
      mysterious: ["asetrate=23040", "aresample=24000", "atempo=1.0417", "lowpass=f=4300"],
      confident: ["asetrate=24720", "aresample=24000", "atempo=0.9709", "equalizer=f=2200:t=q:w=1:g=2"],
      sarcastic: ["asetrate=24480", "aresample=24000", "atempo=0.9804", "equalizer=f=1500:t=q:w=1:g=2"],
      romantic: ["asetrate=23520", "aresample=24000", "atempo=1.0204", "lowpass=f=6000"],
      disgusted: ["asetrate=22560", "aresample=24000", "atempo=1.0638", "lowpass=f=4800"],
      urgent: ["asetrate=25920", "aresample=24000", "atempo=0.9259", "highpass=f=120"],
      dramatic: ["asetrate=22560", "aresample=24000", "atempo=1.0638", "equalizer=f=180:t=q:w=1:g=2"]
    };
    const selectedToneFilters = toneFilters[voiceTone];
    if (narrationAudioAssets.length) {
      const preparedTrackPaths = [];
      const preparedTrackDurations = [];
      for (let index = 0; index < narrationAudioAssets.length; index += 1) {
        const asset = narrationAudioAssets[index];
        const settings = narrationTrackSettings[index] || { startSeconds: null, volume: 1 };
        const preparedPath = path.join(OUTPUT_DIR, jobId + "-audio-track-" + String(index + 1).padStart(2, "0") + ".wav");
        tempFiles.push(preparedPath);
        const trackFilters = ["aresample=24000", "aformat=sample_fmts=s16:channel_layouts=mono"];
        if (Math.abs(speed - 1) > 0.001) trackFilters.push("atempo=" + speed.toFixed(2));
        const effectiveVolume = volume * settings.volume;
        if (Math.abs(effectiveVolume - 1) > 0.001) trackFilters.push("volume=" + effectiveVolume.toFixed(2));
        trackFilters.push(...selectedToneFilters);
        await enqueueProcessing(() => run("ffmpeg", [
          "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", asset.path,
          "-vn", "-af", joinFilterChain(trackFilters), "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", preparedPath
        ]), "prepare uploaded audio track " + (index + 1));
        const measuredDuration = Number(await run("ffprobe", [
          "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", preparedPath
        ]));
        if (!Number.isFinite(measuredDuration) || measuredDuration <= 0) throw new Error("Uploaded audio track " + (index + 1) + " has no measurable audio duration.");
        preparedTrackPaths.push(preparedPath);
        preparedTrackDurations.push(measuredDuration);
      }
      const audioTimeline = buildAudioTrackTimeline(preparedTrackDurations, narrationTrackSettings);
      const preparedTracks = audioTimeline.tracks.map(track => ({ ...track, path: preparedTrackPaths[track.index] }));
      narrationDuration = audioTimeline.duration;
      const inputArgs = [];
      const mixFilters = preparedTracks.map((track, index) => {
        inputArgs.push("-i", track.path);
        const delayMs = Math.round(track.startSeconds * 1000);
        return "[" + index + ":a]adelay=" + delayMs + ":all=1,apad=whole_dur=" + narrationDuration.toFixed(3) + ",atrim=duration=" + narrationDuration.toFixed(3) + "[track" + index + "]";
      });
      const trackLabels = preparedTracks.map((_, index) => "[track" + index + "]").join("");
      mixFilters.push(trackLabels + "amix=inputs=" + preparedTracks.length + ":duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]");
      const mixGraph = joinFilterGraph(mixFilters);
      await enqueueProcessing(() => run("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...inputArgs,
        "-filter_complex", mixGraph, "-map", "[aout]", "-t", narrationDuration.toFixed(3),
        "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", narrationPath
      ]), "mix independent uploaded audio timeline");
      tempFiles.push(narrationPath);
      narrationOffsetMs = narrationDuration * 1000;
      // When there is exactly one uploaded narration file per subtitle cue,
      // use each measured audio track's real timeline rather than estimating
      // caption timing from character counts.
      let cueTimings = buildSubtitleTimingsFromAudioTracks(subtitles, preparedTracks);
      if (!cueTimings && precisionAudioSync && (process.env.GROQ_API_KEY ||
          (process.env.OPENAI_API_KEY && /whisper-1/i.test(process.env.OPENAI_ASR_MODEL || "")))) {
        try {
          console.info("[recap-export] Running opt-in word-level speech alignment", jobId);
          const alignmentTranscript = await transcribeClearSpeech(narrationPath, undefined, { preferWordTimestamps: true });
          cueTimings = alignCuesToWordTimestamps(subtitles, alignmentTranscript.wordTimestamps);
          if (cueTimings) console.info("[recap-export] Word-level alignment accepted", jobId, "words", alignmentTranscript.wordTimestamps.length, "cues", cueTimings.length);
          else console.warn("[recap-export] Word-level transcript did not match every subtitle cue; using safe timing fallback", jobId);
        } catch (alignmentError) {
          console.warn("[recap-export] Word-level alignment unavailable; using safe timing fallback", jobId, alignmentError.message || alignmentError);
        }
      }
      if (cueTimings) {
        alignedSubtitles.push(...cueTimings);
        perCueAudioTracks = true;
        console.info("[recap-export] Subtitle cues aligned to individual uploaded narration tracks", jobId,
          "cues", cueTimings.length, "duration", narrationDuration.toFixed(3), "seconds");
      }
      if (!perCueAudioTracks) {
        const totalWeight = subtitles.reduce((sum, cue) => sum + Math.max(1, Array.from(cue.text).length), 0);
        let cursor = 0;
        subtitles.forEach((cue, index) => {
          const startMs = Math.round(cursor);
          cursor += index === subtitles.length - 1 ? narrationOffsetMs - cursor : narrationOffsetMs * Math.max(1, Array.from(cue.text).length) / totalWeight;
          alignedSubtitles.push({ startMs, endMs: Math.round(cursor), text: cue.text });
        });
        console.info("[recap-export] Uploaded narration tracks do not map one-to-one to subtitle cues; using proportional caption timing", jobId);
      }
      console.info("[recap-export] Mixed uploaded audio timeline", jobId, "tracks", preparedTracks.length, "duration", narrationDuration.toFixed(3), "seconds");
    } else {
      for (let index = 0; index < subtitles.length; index += 1) {
        const cue = subtitles[index];
        const cueStem = path.join(OUTPUT_DIR, jobId + "-voice-" + String(index + 1).padStart(3, "0"));
        // Without imported SRT/VTT, map narration lines proportionally across
        // the source-video timeline. This lets source-audio diarization select a
        // voice for each generated narration line without requiring subtitle files.
        const cueWeight = Math.max(1, Array.from(cue.text).length);
        const totalCueWeight = subtitles.reduce((sum, item) => sum + Math.max(1, Array.from(item.text).length), 0);
        const precedingWeight = subtitles.slice(0, index).reduce((sum, item) => sum + Math.max(1, Array.from(item.text).length), 0);
        const sourceCueStartMs = hasTimedSubtitleCues
          ? cue.startMs
          : totalDuration * 1000 * precedingWeight / totalCueWeight;
        const sourceCueEndMs = hasTimedSubtitleCues
          ? cue.endMs
          : totalDuration * 1000 * (precedingWeight + cueWeight) / totalCueWeight;
        const sourceCueMidpoint = (sourceCueStartMs + sourceCueEndMs) / 2;
        const autoVoice = autoSpeakerSegments.length
          ? autoSpeakerSegments
              .filter(segment => segment.voice && segment.confidence >= 0.65)
              .map(segment => ({ segment, overlap: Math.max(0, Math.min(sourceCueEndMs, segment.endMs) - Math.max(sourceCueStartMs, segment.startMs)) }))
              .filter(item => item.overlap > 0)
              .sort((a, b) => b.overlap - a.overlap)[0]?.segment.voice
          : null;
        const matchedCueVoice = autoSpeakerCueVoices.find(item => item.cueIndex === index)?.voice;
        // Prefer a confident semantic match; otherwise use the detected source-speaker segment at this cue's estimated video time.
        const cueVoice = matchedCueVoice || autoVoice || resolveSpeakerVoice(cue.speaker, speakerVoiceMap, voice);
        const cueRaw = cueStem + (isGeminiVoice ? ".raw.wav" : ".raw.mp3");
        const cueWav = cueStem + ".wav";
        tempFiles.push(cueRaw, cueWav);
        console.info("[recap-export] Generating narration speech cue", jobId, index + 1, "of", subtitles.length, "voice", voice, "tone", voiceTone);
        await enqueueProcessing(async () => {
          if (isGeminiVoice) { await generateGeminiTtsChunk(cue.speechText, voiceTone, cueRaw); return; }
          if (isElevenLabsVoice) {
            const toneTag = TTS_TONE_TAGS[voiceTone] || "";
            const response = await fetch("https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_128", { method: "POST", headers: { "xi-api-key": getElevenLabsApiKey(), "Content-Type": "application/json", Accept: "audio/mpeg" }, body: JSON.stringify({ inputs: [{ text: (toneTag ? toneTag + " " : "") + cue.speechText, voice_id: elevenLabsVoiceId }], model_id: "eleven_v4", language_code: "my" }), signal: AbortSignal.timeout(180000) });
            if (!response.ok) { const body = await response.text(); let parsed = {}; try { parsed = JSON.parse(body); } catch {} throw new Error("ElevenLabs narration failed (" + response.status + "): " + (getElevenLabsErrorMessage(parsed) || body.slice(0, 350))); }
            const bytes = Buffer.from(await response.arrayBuffer());
            if (!bytes.length || (bytes.subarray(0, 3).toString("ascii") !== "ID3" && !(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))) throw new Error("ElevenLabs returned invalid audio data.");
            await writeFile(cueRaw, bytes); return;
          }
          await generateEdgeTtsChunk(cue.speechText, cueVoice, cueRaw);
        });
        const rawInfo = await stat(cueRaw);
        if (!rawInfo.size) throw new Error("Selected narration voice returned empty audio for subtitle " + (index + 1) + ".");
        const cueAudioFilters = [];
        if (Math.abs(speed - 1) > 0.001) cueAudioFilters.push("atempo=" + speed.toFixed(2));
        if (Math.abs(volume - 1) > 0.001) cueAudioFilters.push("volume=" + volume.toFixed(2));
        if (!isGeminiVoice && !isElevenLabsVoice) {
          // Improve Myanmar Edge TTS intelligibility and perceived loudness without pitch-shifting the voice.
          cueAudioFilters.push("highpass=f=75", "lowpass=f=12000", "equalizer=f=2800:t=q:w=1:g=1.5", "acompressor=threshold=0.10:ratio=2:attack=15:release=180");
          cueAudioFilters.push(...selectedToneFilters);
          cueAudioFilters.push("loudnorm=I=-16:TP=-1.5:LRA=11", "alimiter=limit=0.95");
        }
        const cueConvertArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", cueRaw];
        if (cueAudioFilters.length) cueConvertArgs.push("-filter:a", joinFilterChain(cueAudioFilters));
        cueConvertArgs.push("-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", cueWav);
        await enqueueProcessing(() => run("ffmpeg", cueConvertArgs));
        const cueDuration = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", cueWav]));
        if (!Number.isFinite(cueDuration) || cueDuration <= 0) throw new Error("Could not measure Thiha audio for subtitle " + (index + 1) + ".");
        console.info("[recap-export] Narration cue completed", jobId, index + 1, "voice", cueVoice, cue.speaker ? "speaker " + cue.speaker : "default voice", "tone", voiceTone, "chars", Array.from(cue.speechText).length, "audio seconds", cueDuration.toFixed(3), "raw bytes", rawInfo.size);
        if (hasTimedSubtitleCues) {
          const requestedStartMs = cue.startMs;
          if (requestedStartMs < narrationOffsetMs - 50) {
            throw new Error("SRT cue " + (index + 1) + " overlaps the previous generated voice line. Increase the gap between SRT cues or shorten the narration so each line fits its scene.");
          }
          if (requestedStartMs > narrationOffsetMs) {
            const silenceMs = requestedStartMs - narrationOffsetMs;
            const silencePath = cueStem + ".gap.wav";
            tempFiles.push(silencePath);
            await enqueueProcessing(() => run("ffmpeg", [
              "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
              "-f", "lavfi", "-i", "anullsrc=channel_layout=mono:sample_rate=24000",
              "-t", (silenceMs / 1000).toFixed(3), "-ar", "24000", "-ac", "1",
              "-c:a", "pcm_s16le", silencePath
            ]), "create SRT scene-alignment silence gap");
            audioCuePaths.push(silencePath);
            narrationOffsetMs = requestedStartMs;
          }
        }
        const startMs = Math.round(narrationOffsetMs);
        narrationOffsetMs += cueDuration * 1000;
        const endMs = Math.round(narrationOffsetMs);
        if (hasTimedSubtitleCues && index < subtitles.length - 1 &&
            endMs > subtitles[index + 1].startMs + 50) {
          throw new Error("SRT cue " + (index + 1) + " voice is longer than the time available before the next scene. Add more time to that SRT cue or shorten its Burmese narration.");
        }
        alignedSubtitles.push({ startMs, endMs, text: cue.text });
        audioCuePaths.push(cueWav);
        job.completedClips = index + 1;
        job.progress = Math.round(((index + 1) / job.totalClips) * 35);
        await updateJob(job);
      }
  
      narrationDuration = narrationOffsetMs / 1000;
    }

    let soundEffectEndSeconds = 0;
    for (let index = 0; index < audioAssets.length; index += 1) {
      const settings = audioTrackSettings[index];
      if (settings?.kind === "sfx") {
        const effectDuration = Number(await run("ffprobe", [
          "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioAssets[index].path
        ]));
        if (!Number.isFinite(effectDuration) || effectDuration <= 0) throw new Error("Sound effect track " + (index + 1) + " has no measurable duration.");
        soundEffectEndSeconds = Math.max(soundEffectEndSeconds, (settings.startSeconds ?? 0) + effectDuration);
      }
      if (settings?.kind === "bgm" && (settings.startSeconds ?? 0) >= Math.max(totalDuration, narrationDuration)) {
        throw new Error("Background music must start before the end of the video or narration timeline.");
      }
    }
    // Keep the output bounded by the video timeline. SFX/BGM are trimmed at
    // the video endpoint and must not extend the MP4 after the picture ends.
    let outputDuration = Math.max(totalDuration, narrationDuration);
    if (outputDuration > 3600) throw new Error("Final video and audio timeline cannot exceed 60 minutes.");
    if (hasTimedSubtitleCues && narrationDuration > totalDuration + 0.05) {
      throw new Error("SRT အချိန်နဲ့ အသံဖိုင်အရှည်က ဗီဒီယိုအချိန်ထက် ကျော်နေပါတယ်။ SRT အချိန်ကို ပြန်ချိန်ပြီး Export လုပ်ပါ။");
    }
    // With imported SRT/VTT, cue start times remain authoritative. Without timed
    // subtitles, map the complete source timeline to the measured narration duration.
    // There is deliberately no fixed percentage cap: cue intervals can speed up
    // or slow down as required, while narration remains at its generated speed.
    const requestedVideoStretchFactor = hasTimedSubtitleCues ? 1 : narrationDuration / totalDuration;
    const videoStretchPolicy = getVideoStretchPolicy(requestedVideoStretchFactor);
    const videoStretchFactor = videoStretchPolicy.factor;
    const videoStretchLimited = videoStretchPolicy.limited;
    console.info("[recap-export] Variable video timing selected", jobId,
      "requested", requestedVideoStretchFactor.toFixed(3) + "x", "narration remains at original speed");
    // For imported SRT/VTT, retime each source-scene interval to the measured
    // duration of its matching generated narration cue. Cue starts remain fixed;
    // the video inside each cue is sped up/slowed down independently, while the
    // silent gaps between cues are time-mapped linearly back to the next cue.
    // Uploaded narration can use the same per-scene retiming when there is
    // exactly one measured audio track per subtitle cue. Retain the legacy path
    // for multi-cue audio tracks and when source audio is intentionally retained.
    let perSceneVideoTimingFilter = null;
    let perSceneVideoOutputDuration = null;
    let perSceneSlowdownLimited = false;
    if ((hasTimedSubtitleCues || autoSceneSync) && (!narrationAudioAssets.length || perCueAudioTracks) && sourceAudioVolume <= 0 &&
        alignedSubtitles.length === subtitles.length) {
      const timingPoints = [{ source: 0, target: 0 }];
      if (hasTimedSubtitleCues) {
        for (let index = 0; index < subtitles.length; index += 1) {
          timingPoints.push(
            { source: subtitles[index].startMs / 1000, target: alignedSubtitles[index].startMs / 1000 },
            { source: subtitles[index].endMs / 1000, target: alignedSubtitles[index].endMs / 1000 }
          );
        }
        timingPoints.push({ source: totalDuration, target: totalDuration });
      } else {
        // No SRT/VTT is required: split the source timeline by each narration
        // sentence's share of the script, then map each interval to the actual
        // measured TTS cue duration produced above.
        const totalWeight = subtitles.reduce((sum, cue) => sum + Math.max(1, Array.from(cue.text).length), 0);
        let sourceCursor = 0;
        for (let index = 0; index < subtitles.length; index += 1) {
          const sourceStart = sourceCursor;
          sourceCursor = index === subtitles.length - 1
            ? totalDuration
            : sourceCursor + totalDuration * Math.max(1, Array.from(subtitles[index].text).length) / totalWeight;
          timingPoints.push(
            { source: sourceStart, target: alignedSubtitles[index].startMs / 1000 },
            { source: sourceCursor, target: alignedSubtitles[index].endMs / 1000 }
          );
        }
      }
      timingPoints.sort((a, b) => a.source - b.source);
      const points = [];
      let validTiming = true;
      for (const point of timingPoints) {
        const previous = points[points.length - 1];
        if (previous && Math.abs(point.source - previous.source) < 0.001) {
          if (Math.abs(point.target - previous.target) > 0.05) validTiming = false;
          continue;
        }
        if (previous && (point.target <= previous.target || point.source <= previous.source)) {
          validTiming = false;
          break;
        }
        points.push(point);
      }
      if (validTiming && points.length >= 2 && !isAcceptablePerSceneVideoTiming(points)) {
        validTiming = false;
        console.warn("[recap-export] Per-scene timing skipped because its source/target points are not monotonic", jobId);
      }
      if (validTiming && points.length >= 2) {
        let expression = points[points.length - 1].target.toFixed(6);
        for (let index = points.length - 2; index >= 0; index -= 1) {
          const from = points[index];
          const to = points[index + 1];
          const slope = (to.target - from.target) / (to.source - from.source);
          const mapped = "(" + from.target.toFixed(6) + "+(T-" + from.source.toFixed(6) + ")*" + slope.toFixed(8) + ")";
          expression = "if(lt(T," + to.source.toFixed(6) + ")," + mapped + "," + expression + ")";
        }
        perSceneVideoTimingFilter = "setpts=PTS-STARTPTS,setpts='" + expression + "/TB'";
        perSceneVideoOutputDuration = points[points.length - 1].target;
        console.info("[recap-export] Enabled per-scene video retiming from measured narration cue durations", jobId,
          "timing points", points.length, "scene cues", subtitles.length);
      } else {
        console.warn("[recap-export] Per-scene retiming skipped because imported cue intervals overlap or cannot form a monotonic timeline", jobId);
      }
    }
    // Match the mux duration to the actual mapped video endpoint. Reject invalid
    // timing before encoding instead of leaving an audio-only tail in the MP4.
    outputDuration = perSceneVideoOutputDuration ?? (totalDuration * videoStretchFactor);
    assertAudioFitsVideo(outputDuration, narrationDuration);
    if (soundEffectEndSeconds > outputDuration + 0.12) {
      console.info("[recap-export] Sound effects will be trimmed at the video endpoint", jobId,
        "effect end", soundEffectEndSeconds.toFixed(3), "video end", outputDuration.toFixed(3));
    }
    // Keep narration and source audio at their natural speed. Video intervals
    // are time-mapped without a fixed speed percentage cap.
    const sourceAudioTempoFilters = [];
    if (Math.abs(videoStretchFactor - 1) > 0.01) {
      console.info("[recap-export] Retiming full source video to match narration without freezing the last frame", jobId,
        "video", totalDuration.toFixed(3), "output", outputDuration.toFixed(3), "stretch", videoStretchFactor.toFixed(3) + "x");
    }
    const minimumVoiceCoverage = Number(process.env.RECAP_MIN_VOICE_COVERAGE) || 0.75;
    const voiceCoverage = narrationDuration / totalDuration;
    console.info("[recap-export] Thiha narration coverage", jobId, "voice seconds", narrationDuration.toFixed(3), "timeline seconds", totalDuration.toFixed(3), "coverage", (voiceCoverage * 100).toFixed(1) + "%", "minimum", (minimumVoiceCoverage * 100).toFixed(1) + "%");
    if (!narrationAudioAssets.length && voiceCoverage < minimumVoiceCoverage) {
      throw new Error("Thiha အသံက ဗီဒီယိုအချိန်ရဲ့ " + (voiceCoverage * 100).toFixed(1) + "% ပဲရှိပါတယ်။ ဇာတ်ညွှန်းအပြည့်မပါသေးနိုင်လို့ Export ကို ရပ်ထားပါတယ်။ ၅၉ စက္ကန့်ဗီဒီယိုအတွက် စာကြောင်း ၂ ကြောင်းလို စာသားတိုနဲ့ မထုတ်ပါနဲ့။ ဇာတ်ကြောင်းအပြည့်အစုံကို ထည့်ပြီး ပြန် Export လုပ်ပါ။");
    }

    const stamp = value => {
      const safe = Math.max(0, Math.floor(value));
      const hours = Math.floor(safe / 3600000).toString().padStart(2, "0");
      const minutes = Math.floor((safe % 3600000) / 60000).toString().padStart(2, "0");
      const seconds = Math.floor((safe % 60000) / 1000).toString().padStart(2, "0");
      const millis = (safe % 1000).toString().padStart(3, "0");
      return hours + ":" + minutes + ":" + seconds + "," + millis;
    };
    const srt = alignedSubtitles.map((cue, index) =>
      (index + 1) + "\n" + stamp(cue.startMs) + " --> " + stamp(cue.endMs) + "\n" + normalizeBurmeseSubtitleText(cue.text)
    ).join("\n\n") + "\n";
    await writeFile(subtitlePath, "\uFEFF" + srt, "utf8");
    tempFiles.push(subtitlePath);

    if (!narrationAudioAssets.length) {
      await writeFile(narrationConcatPath, audioCuePaths.map(file => "file '" + file.replace(/'/g, "'\\''") + "'").join("\n") + "\n", "utf8");
      tempFiles.push(narrationConcatPath);
      await enqueueProcessing(() => run("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-f", "concat", "-safe", "0", "-i", narrationConcatPath,
        "-c:a", "pcm_s16le", narrationPath
      ]));
      tempFiles.push(narrationPath);
      const joinedAudioDuration = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", narrationPath]));
      if (!Number.isFinite(joinedAudioDuration) || Math.abs(joinedAudioDuration - narrationDuration) > 0.15) {
        throw new Error("Thiha audio alignment check failed: generated voice duration and subtitle timeline differ.");
      }
    }

    // Use the uploaded source directly. The previous pipeline encoded every source
    // frame into a temporary MP4 and then encoded it again with subtitles/masks.
    // A single final encode is substantially faster and avoids an intermediate quality loss.
    const joinedPath = video.path;
    job.progress = 82;
    job.completedClips = subtitles.length + 1;
    await updateJob(job);
    const escapedSubtitlePath = subtitlePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
    const escapedSubtitleAssPath = subtitleAssPath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
    const outputWidth = aspectRatio === "9:16" ? outputSize : aspectRatio === "16:9" ? Math.round(outputSize * 16 / 9) : outputSize;
    const outputHeight = aspectRatio === "9:16" ? Math.round(outputSize * 16 / 9) : aspectRatio === "16:9" ? outputSize : outputSize;
    const assTime = value => {
      const centiseconds = Math.max(0, Math.floor(Number(value || 0) / 10));
      const hours = Math.floor(centiseconds / 360000).toString();
      const minutes = Math.floor((centiseconds % 360000) / 6000).toString().padStart(2, "0");
      const seconds = Math.floor((centiseconds % 6000) / 100).toString().padStart(2, "0");
      const fraction = (centiseconds % 100).toString().padStart(2, "0");
      return hours + ":" + minutes + ":" + seconds + "." + fraction;
    };
    const escapeAssText = value => normalizeBurmeseSubtitleText(value).replace(/\\/g, "\\\\").replace(/{/g, "\\{").replace(/}/g, "\\}").replace(/\r?\n/g, "\\N");
    const assFontSize = Math.max(12, Math.round(subtitleFontSize * outputWidth / subtitlePreviewWidth));
    const subtitleCenterY = Math.round(outputHeight * (1 - subtitlePosition / 100));
    const horizontalMargin = Math.round(outputWidth * 0.05);
    const verticalMargin = Math.round(outputHeight * 0.04);
    const graphemeSegmenter = new Intl.Segmenter("my", { granularity: "grapheme" });
    // Keep captions to a readable two-line block instead of shrinking long paragraphs
    // into a tiny vertical stack on mobile video.
    const maxCaptionGraphemes = Math.max(18, Math.floor((outputWidth * 0.84) / (assFontSize * 0.90)));
    const wrapMyanmarSubtitleText = value => {
      const paragraphs = String(value || "").normalize("NFC").replace(/\r/g, "").split("\n");
      return paragraphs.map(paragraph => {
        const graphemes = Array.from(graphemeSegmenter.segment(paragraph), part => part.segment);
        const lines = [];
        let line = [];
        for (const grapheme of graphemes) {
          if (line.length >= maxCaptionGraphemes && !/^\s+$/u.test(grapheme)) {
            let breakAt = -1;
            for (let index = line.length - 1; index >= 0; index -= 1) {
              if (/^\s+$/u.test(line[index])) { breakAt = index; break; }
            }
            if (breakAt > 0) {
              lines.push(line.slice(0, breakAt).join("").trimEnd());
              line = line.slice(breakAt + 1);
            } else {
              lines.push(line.join(""));
              line = [];
            }
          }
          line.push(grapheme);
        }
        if (line.length) lines.push(line.join(""));
        return lines.join("\n");
      }).join("\n");
    };
    const assHeader = [
      "[Script Info]", "ScriptType: v4.00+", "PlayResX: " + outputWidth, "PlayResY: " + outputHeight,
      "WrapStyle: 0", "ScaledBorderAndShadow: yes", "", "[V4+ Styles]",
      "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      "Style: Default," + subtitleFont + "," + assFontSize + "," + subtitleColor + ",&H000000FF," + subtitleOutlineColor + "," + subtitleBackColor + "," + (subtitleBold ? -1 : 0) + ",0,0,0,100,100,0,0," + (subtitleBackgroundEnabled ? 3 : 1) + "," + (subtitleBackgroundEnabled ? 0.8 : subtitleOutlineWidth) + "," + subtitleShadow + ",5," + horizontalMargin + "," + horizontalMargin + ",0,1",
      "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    ].join("\n");
    const assEvents = alignedSubtitles.map(cue => {
      const wrappedText = wrapMyanmarSubtitleText(cue.text);
      const lineCount = Math.max(1, wrappedText.split("\n").length);
      const cueFontSize = Math.max(18, Math.min(assFontSize, Math.floor((outputHeight * 0.24) / (lineCount * 1.45))));
      const cueHeight = cueFontSize * 1.45 * lineCount;
      const minCenterY = verticalMargin + cueHeight / 2;
      const maxCenterY = outputHeight - verticalMargin - cueHeight / 2;
      const cueCenterY = minCenterY <= maxCenterY
        ? Math.max(minCenterY, Math.min(maxCenterY, subtitleCenterY))
        : outputHeight / 2;
      return "Dialogue: 0," + assTime(cue.startMs) + "," + assTime(cue.endMs) +
        ",Default,," + horizontalMargin + "," + horizontalMargin + ",0,,{\\an5\\fs" + cueFontSize +
        "\\pos(" + Math.round(outputWidth / 2) + "," + Math.round(cueCenterY) + ")}" + escapeAssText(wrappedText);
    }).join("\n");
    await writeFile(subtitleAssPath, assHeader + "\n" + assEvents + "\n", "utf8");
    tempFiles.push(subtitleAssPath);
    const subtitleFilter = "subtitles=filename='" + escapedSubtitleAssPath + "':charenc=UTF-8";
    const baseVideoFilters = [
      "scale=" + outputWidth + ":" + outputHeight + ":force_original_aspect_ratio=increase",
      "crop=" + outputWidth + ":" + outputHeight,
      "fps=30",
      ...(perSceneVideoTimingFilter ? [perSceneVideoTimingFilter] : ["setpts=PTS*" + videoStretchFactor.toFixed(8)])
    ];
    const safeWatermark = watermark.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'").replace(/%/g, "\\%").replace(/,/g, "\\,");
    const watermarkYExpression = "h-text_h-h*" + (watermarkY / 100).toFixed(3);
    const designVideoFilters = [];
    if (watermark) designVideoFilters.push("drawtext=text='" + safeWatermark + "':fontsize=" + watermarkSize + ":fontcolor=white:borderw=2:bordercolor=black@0.65:x=(w-text_w)*" + (watermarkX / 100).toFixed(3) + ":y=" + watermarkYExpression);
    const baseVideoFilter = joinFilterChain(baseVideoFilters);
    const overlayDesign = joinFilterChain(designVideoFilters);
    console.info("[recap-export] Muxing full narration with blur masks and subtitles", jobId, "duration", narrationDuration, "masks", blurMasks.length, "subtitle mode", subtitleEnabled ? subtitleSizeLevel : "OFF");
    const finalArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-filter_complex_threads", "0", "-threads", "0", "-i", joinedPath, "-i", narrationPath];
    if (logoAsset) finalArgs.push("-i", logoAsset.path);
    let nextAudioInputIndex = logoAsset ? 3 : 2;
    const extraAudioTracks = audioAssets.map((asset, index) => ({ asset, settings: audioTrackSettings[index], assetIndex: index }))
      .filter(item => item.settings && item.settings.kind !== "narration")
      .map(item => {
        if (item.settings.kind === "bgm") finalArgs.push("-stream_loop", "-1");
        finalArgs.push("-i", item.asset.path);
        return { ...item, inputIndex: nextAudioInputIndex++ };
      });
    const filterParts = [];
    let currentLabel = "0:v";
    if (blurMasks.length) {
      filterParts.push("[0:v]" + baseVideoFilter + "[maskbase0]");
      currentLabel = "maskbase0";
      blurMasks.forEach((mask, index) => {
        // Keep crop geometry even so FFmpeg's yuv420p chroma planes can crop every mask safely.
        const x = Math.min(outputWidth - 2, Math.max(0, Math.round(outputWidth * mask.x / 100 / 2) * 2));
        const y = Math.min(outputHeight - 2, Math.max(0, Math.round(outputHeight * mask.y / 100 / 2) * 2));
        const width = Math.max(2, Math.min(outputWidth - x, Math.round(outputWidth * mask.width / 100 / 2) * 2));
        const height = Math.max(2, Math.min(outputHeight - y, Math.round(outputHeight * mask.height / 100 / 2) * 2));
        filterParts.push("[" + currentLabel + "]split=2[maskmain" + index + "][maskcrop" + index + "]");
        filterParts.push("[maskcrop" + index + "]crop=" + width + ":" + height + ":" + x + ":" + y + ",boxblur=12:2[maskblur" + index + "]");
        const nextLabel = "maskbase" + (index + 1);
        filterParts.push("[maskmain" + index + "][maskblur" + index + "]overlay=" + x + ":" + y + "[" + nextLabel + "]");
        currentLabel = nextLabel;
      });
      filterParts.push("[" + currentLabel + "]" + (overlayDesign || "null") + "[subbed]");
    } else filterParts.push("[0:v]" + joinFilterChain([baseVideoFilter, overlayDesign || "null"]) + "[subbed]");
    // Keep subtitles as the final visual layer so blur masks and logos can never
    // obscure Burmese captions, even when their preview rectangles overlap.
    if (logoAsset) {
      filterParts.push("[2:v]scale=" + Math.round(outputWidth * logoWidth / 100) + ":-1[logo]");
      filterParts.push("[subbed][logo]overlay=x=W*" + (logoX / 100).toFixed(3) + ":y=H*" + (logoY / 100).toFixed(3) + ":format=auto[designed]");
    } else filterParts.push("[subbed]null[designed]");
    if (subtitleEnabled) filterParts.push("[designed]" + subtitleFilter + "[vout]");
    else filterParts.push("[designed]null[vout]");
    const sourceAudioProbe = await run("ffprobe", [
      "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=index", "-of", "json", joinedPath
    ]);
    const sourceHasAudio = (JSON.parse(sourceAudioProbe).streams || []).length > 0;
    filterParts.push("[1:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[narration]");
    const audioMixLabels = [];
    // FFmpeg filter outputs are single-consumer labels. Split narration once for
    // the final mix and once for each sidechain compressor that needs it.
    const narrationBranches = ["narrationmix"];
    const sourceDuckingBranch = sourceHasAudio && sourceAudioVolume > 0 ? "narrationduck_source" : null;
    if (sourceDuckingBranch) narrationBranches.push(sourceDuckingBranch);
    extraAudioTracks.forEach((track, index) => {
      if (track.settings.kind === "bgm") narrationBranches.push("narrationduck_bgm_" + index);
    });
    filterParts.push("[narration]asplit=" + narrationBranches.length + narrationBranches.map(label => "[" + label + "]").join(""));
    if (sourceHasAudio && sourceAudioVolume > 0) {
      filterParts.push("[0:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo," +
        (sourceAudioTempoFilters.length ? sourceAudioTempoFilters.join(",") + "," : "") +
        "apad=whole_dur=" + outputDuration.toFixed(3) + ",atrim=duration=" + outputDuration.toFixed(3) +
        ",volume=" + sourceAudioVolume.toFixed(2) + "[original]");
      filterParts.push("[original][" + sourceDuckingBranch + "]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=350[ducked]");
      audioMixLabels.push("[ducked]");
    }
    audioMixLabels.push("[narrationmix]");
    extraAudioTracks.forEach((track, index) => {
      const startSeconds = track.settings.startSeconds === null ? 0 : track.settings.startSeconds;
      const delayMs = Math.round(startSeconds * 1000);
      const label = "extraaudio" + index;
      filterParts.push("[" + track.inputIndex + ":a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=" + delayMs + ":all=1,volume=" + track.settings.volume.toFixed(2) + ",apad=whole_dur=" + outputDuration.toFixed(3) + ",atrim=duration=" + outputDuration.toFixed(3) + "[" + label + "]");
      if (track.settings.kind === "bgm") {
        const duckedLabel = "bgmduck" + index;
        filterParts.push("[" + label + "][narrationduck_bgm_" + index + "]sidechaincompress=threshold=0.025:ratio=6:attack=25:release=400[" + duckedLabel + "]");
        audioMixLabels.push("[" + duckedLabel + "]");
      } else {
        audioMixLabels.push("[" + label + "]");
      }
    });
    const finalAudioMix = audioMixLabels.length === 1
      ? audioMixLabels[0] + "anull,alimiter=limit=0.95,apad=whole_dur=" + outputDuration.toFixed(3) + ",atrim=duration=" + outputDuration.toFixed(3) + "[aout]"
      : audioMixLabels.join("") + "amix=inputs=" + audioMixLabels.length + ":duration=longest:dropout_transition=2:normalize=0,alimiter=limit=0.95,apad=whole_dur=" + outputDuration.toFixed(3) + ",atrim=duration=" + outputDuration.toFixed(3) + "[aout]";
    filterParts.push(finalAudioMix);
    const finalFilterGraph = joinFilterGraph(filterParts);
    console.info("[recap-export] Validated FFmpeg filter graph", jobId, "filters", filterParts.length, "hasEmptyComponent", false);
    finalArgs.push("-filter_complex", finalFilterGraph, "-map", "[vout]", "-map", "[aout]");
    finalArgs.push(
      "-c:v", "libx264", "-preset", "ultrafast", "-threads", "0", "-crf", "23", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "160k", "-t", String(outputDuration),
      "-movflags", "+faststart", outputPath
    );
    await enqueueProcessing(() => run("ffmpeg", finalArgs));
    const syncProbe = await run("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_type,start_time,duration",
      "-of", "json", outputPath
    ]);
    const syncStreams = JSON.parse(syncProbe).streams || [];
    const videoStream = syncStreams.find(stream => stream.codec_type === "video");
    const audioStream = syncStreams.find(stream => stream.codec_type === "audio");
    if (!videoStream || !audioStream) throw new Error("Final MP4 must contain both video and audio streams.");
    const videoStart = Number(videoStream.start_time || 0);
    const audioStart = Number(audioStream.start_time || 0);
    const videoStreamDuration = Number(videoStream.duration);
    const audioStreamDuration = Number(audioStream.duration);
    if (![videoStart, audioStart, videoStreamDuration, audioStreamDuration].every(Number.isFinite)) {
      throw new Error("Final MP4 audio/video timing could not be verified.");
    }
    const startDrift = Math.abs(videoStart - audioStart);
    const endDrift = Math.abs(videoStreamDuration - audioStreamDuration);
    const syncWasLimited = videoStretchLimited || perSceneSlowdownLimited;
    if (startDrift > 0.05 || endDrift > 0.12) {
      throw new Error("Final MP4 audio/video timing validation failed: audio and video endpoints differ by " + endDrift.toFixed(3) + "s. The MP4 was not saved.");
    }
    assertAudioFitsVideo(videoStreamDuration, audioStreamDuration);
    if (syncWasLimited) {
      job.audioVideoSync = "sync-limited";
      job.audioVideoSyncWarning = "Auto Sync reached a timing limit. Audio and video durations were kept equal, but some scene timing may remain unmatched.";
      console.warn("[recap-export] Export completed with capped sync timing; audio/video endpoints match", jobId,
        "video", videoStreamDuration.toFixed(3), "audio", audioStreamDuration.toFixed(3), "difference", endDrift.toFixed(3), "seconds");
    } else {
      job.audioVideoSync = "aligned";
      job.audioVideoSyncWarning = null;
      console.info("[recap-export] Final MP4 A/V timing verified", jobId, "start drift", startDrift.toFixed(3), "s", "duration drift", endDrift.toFixed(3), "s");
    }
    const info = await stat(outputPath);
    if (!info.size) throw new Error("FFmpeg produced an empty final MP4.");
    await persistGeneratedAsset(outputFilename, "generated-clips", "video/mp4");
    const subtitleFilename = path.basename(subtitlePath);
    const subtitleInfo = await stat(subtitlePath);
    await persistGeneratedAsset(subtitleFilename, "generated-clips", "application/x-subrip");
    if (!hasRemoteCatalog) {
      const subtitleTempIndex = tempFiles.indexOf(subtitlePath);
      if (subtitleTempIndex >= 0) tempFiles.splice(subtitleTempIndex, 1);
    }
    job.subtitleFile = { filename: subtitleFilename, url: "/media/" + subtitleFilename, size: subtitleInfo.size };
    job.clips = [{ index: 1, filename: outputFilename, duration: outputDuration, size: info.size, url: "/media/" + outputFilename }];
    job.audioDuration = narrationDuration;
    job.subtitleCueCount = alignedSubtitles.length;
    job.audioSubtitleTiming = "speech-aligned";
    job.completedClips = job.totalClips; job.progress = 100; job.status = "completed"; job.completedAt = Date.now();
    await updateJob(job);
  } catch (error) {
    console.error("[recap-export] Export failed", jobId, error.stack || error.message || error);
    job.status = "failed"; job.error = error.message || "Final recap export failed."; job.failedAt = Date.now();
    await unlink(outputPath).catch(() => {});
    await deleteGeneratedAsset(outputFilename, "generated-clips").catch(cleanupError => console.error("Recap export cleanup failed:", cleanupError.message || cleanupError));
    await deleteGeneratedAsset(path.basename(subtitlePath), "generated-clips").catch(cleanupError => console.error("Recap SRT cleanup failed:", cleanupError.message || cleanupError));
    job.clips = []; job.subtitleFile = null; job.progress = 0;
    await updateJob(job).catch(saveError => console.error("Could not persist failed recap job:", saveError.message || saveError));
  } finally {
    await Promise.all(tempFiles.map(file => unlink(file).catch(() => {})));
    for (const asset of audioAssets) recapAssets.delete(asset.id);
    if (logoAsset) recapAssets.delete(logoAsset.id);
  }
});

app.get("/api/version", (_req, res) => {
  res.set("Cache-Control", "no-store").json({ commit: process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || null, service: "cinema-vault" });
});

app.get("/api/jobs/:jobId", async (req, res) => {
  let job = jobs.get(req.params.jobId);
  if (!job && hasRemoteCatalog) {
    try {
      const rows = await supabaseJobsRequest("GET", req.params.jobId);
      if (Array.isArray(rows) && rows[0]?.payload) { job = rows[0].payload; jobs.set(job.id, job); }
    } catch (error) { return res.status(503).json({ error: error.message || "Could not load saved processing job." }); }
  }
  if (!job) return res.status(404).json({ error: "Processing job not found. Start the task again; the uploaded source video remains saved." });
  res.set("Cache-Control", "no-store").json({ job });
});

app.get("/media/:filename", async (req, res) => {
  const filename = req.params.filename;
  if (!filename || path.basename(filename) !== filename || filename.includes("\\") || filename.includes("/")) {
    return res.status(400).json({ error: "Invalid media filename." });
  }
  const localPath = path.join(OUTPUT_DIR, filename);
  if (existsSync(localPath)) return res.sendFile(localPath);
  if (!hasRemoteCatalog) return res.status(404).json({ error: "Generated media file not found." });

  try {
    const records = await supabaseMediaAssetsRequest("GET");
    if (!Array.isArray(records)) throw new Error("Supabase media library returned an invalid response.");
    const allowed = item => item && ["generated-clips", "tts-audio"].includes(item.bucket) &&
      typeof item.object_path === "string" && path.basename(item.object_path) === item.object_path &&
      typeof item.filename === "string" && path.basename(item.filename) === item.filename;

    const manifestRecord = records.find(item => allowed(item) && item.filename === filename + ".manifest.json");
    if (manifestRecord) {
      const manifestBytes = await supabaseObjectRequest("GET", manifestRecord.bucket, manifestRecord.object_path);
      const manifest = JSON.parse(manifestBytes.toString("utf8"));
      if (manifest?.version !== 1 || manifest.filename !== filename ||
          path.basename(manifest.filename) !== manifest.filename ||
          !Array.isArray(manifest.parts) || manifest.parts.length < 1 || manifest.parts.length > 100 ||
          !Number.isSafeInteger(manifest.size) || manifest.size < 1) {
        throw new Error("Generated media chunk manifest is invalid.");
      }

      const tempPath = localPath + "." + randomUUID() + ".tmp";
      try {
        await writeFile(tempPath, Buffer.alloc(0), { flag: "wx" });
        let restoredSize = 0;
        for (const part of manifest.parts) {
          if (typeof part?.objectPath !== "string" || path.basename(part.objectPath) !== part.objectPath ||
              !part.objectPath.startsWith(filename + ".part-") ||
              !Number.isSafeInteger(part.size) || part.size < 1 || part.size > MAX_STORAGE_OBJECT_BYTES) {
            throw new Error("Generated media manifest contains an invalid part.");
          }
          const bytes = await supabaseObjectRequest("GET", manifestRecord.bucket, part.objectPath);
          if (bytes.length !== part.size) throw new Error("Generated media chunk size mismatch.");
          await appendFile(tempPath, bytes);
          restoredSize += bytes.length;
        }
        if (restoredSize !== manifest.size) throw new Error("Restored generated media size mismatch.");
        await rename(tempPath, localPath);
        console.info("[storage] Restored requested generated media", filename, restoredSize, "bytes");
      } catch (error) {
        await unlink(tempPath).catch(() => {});
        throw error;
      }
      return res.sendFile(localPath);
    }

    const record = records.find(item => allowed(item) && item.filename === filename);
    if (!record) return res.status(404).json({ error: "Generated media file not found." });
    const bytes = await supabaseObjectRequest("GET", record.bucket, record.object_path);
    if (Number(record.size) > 0 && bytes.length !== Number(record.size)) {
      throw new Error("Generated media file size mismatch.");
    }
    const tempPath = localPath + "." + randomUUID() + ".tmp";
    try {
      await writeFile(tempPath, bytes, { flag: "wx" });
      await rename(tempPath, localPath);
    } catch (error) {
      await unlink(tempPath).catch(() => {});
      throw error;
    }
    console.info("[storage] Restored requested generated media", filename, bytes.length, "bytes");
    return res.sendFile(localPath);
  } catch (error) {
    console.error("[storage] Could not restore requested media:", filename, error.message || error);
    return res.status(503).json({ error: error.message || "Generated media could not be restored." });
  }
});
app.use("/media", express.static(OUTPUT_DIR, { fallthrough: false, maxAge: "1h" }));
app.get("/source/:storedName", async (req, res) => {
  const storedName = path.basename(req.params.storedName);
  const video = [...videos.values()].find(item => item.storedName === storedName);
  if (!video) return res.status(404).json({ error: "Uploaded video not found." });
  try {
    await ensureVideoAvailable(video);
    return res.sendFile(video.path);
  } catch (error) {
    return res.status(503).json({ error: error.message || "Source video could not be restored from storage." });
  }
});
app.use(express.static(path.join(ROOT, "dist")));
app.get("/{*splat}", (_req, res) => res.sendFile(path.join(ROOT, "dist", "index.html")));
app.use((error, _req, res, _next) => {
  res.status(500).json({ error: error.message || "Unexpected server error." });
});

void (async () => {
  const restoreTasks = [
    ["uploaded video index", restoreVideoIndex],
    ["processing jobs", restoreProcessingJobs]
  ];
  const failures = [];
  for (const [label, restore] of restoreTasks) {
    try {
      await restore();
      console.info("[startup] Restored", label);
    } catch (error) {
      const message = error?.message || String(error);
      failures.push(label + ": " + message);
      console.error("[startup] Could not restore " + label + ":", message);
    }
  }
  if (failures.length) {
    startupError = "Saved data restoration failed: " + failures.join("; ");
    console.error("[startup] API remains in starting state until saved data can be restored.");
    return;
  }
  startupReady = true;
  console.info("[startup] Cinema Vault is ready to serve API requests.");
})();