import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { splitNarrationIntoCues } from "./narrationCues.js";

function run(command, args, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-5000); });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr || command + " exited with code " + code));
    });
  });
}

function parseModelJson(value) {
  const text = String(value || "").trim().replace(/^\x60\x60\x60(?:json)?/i, "").replace(/\x60\x60\x60$/u, "").trim();
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Gemini Scene Analysis returned invalid JSON.");
  return JSON.parse(text.slice(start, end + 1));
}

async function askGemini(parts, apiKey, primaryModel) {
  const fallbackModel = process.env.GEMINI_SCENE_FALLBACK_MODEL || "gemini-3.5-flash-lite";
  const models = [...new Set([primaryModel, fallbackModel].filter(Boolean))];
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  const maxAttemptsPerModel = 2;
  let lastError = null;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";

    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt += 1) {
      let response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 4096 }
          }),
          signal: AbortSignal.timeout(120000)
        });
      } catch (error) {
        lastError = error;
        if (attempt === maxAttemptsPerModel) break;
        const delayMs = 1200 * attempt;
        console.warn("[semantic-scene-sync] Gemini network error on", model, "- retrying", attempt, "of", maxAttemptsPerModel);
        await new Promise(resolve => setTimeout(resolve, delayMs));
        continue;
      }

      const payload = await response.json().catch(() => ({}));
      if (response.ok) {
        const raw = (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
        console.info("[semantic-scene-sync] Scene analysis succeeded with model", model);
        return { data: parseModelJson(raw), model };
      }

      const detail = payload?.error?.message || "Request failed.";
      lastError = new Error("Gemini Scene Analysis (" + response.status + "): " + detail);
      if (!retryableStatuses.has(response.status) || attempt === maxAttemptsPerModel) break;

      const retryAfter = Number(response.headers.get("retry-after"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(10000, retryAfter * 1000)
        : 1200 * attempt;
      console.warn("[semantic-scene-sync] Gemini returned", response.status, "for", model, "- retrying", attempt, "of", maxAttemptsPerModel);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }

    if (modelIndex < models.length - 1 && (lastError instanceof Error)) {
      console.warn("[semantic-scene-sync] Primary model", model, "unavailable; switching automatically to", models[modelIndex + 1]);
    }
  }

  if (lastError?.message?.includes("(503)")) {
    throw new Error("Gemini Scene Analysis (503): Primary နှင့် အစားထိုး Model နှစ်ခုလုံး မရနိုင်သေးပါ။ ခဏနားပြီး ထပ်စမ်းပါ။");
  }
  throw lastError || new Error("Gemini Scene Analysis failed on all configured models.");
}

/**
 * Samples the movie at regular intervals, describes visible action, then asks
 * Gemini to align narration cues to distinct source scenes in chronological order.
 * The function intentionally refuses uncertain matches and never repeats a scene.
 */
export async function analyzeNarrationSceneMatches(videoPath, narrationText, durationSeconds) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Scene Sync အတွက် GEMINI_API_KEY လိုအပ်ပါတယ်။");
  const model = process.env.GEMINI_SCENE_MODEL || process.env.GEMINI_OCR_MODEL || "gemini-3.5-flash-lite";
  const cues = splitNarrationIntoCues(narrationText);
  if (!cues.length || cues.length > 200) throw new Error("Narration ကို စာကြောင်း ၁ မှ ၂၀၀ အတွင်း ခွဲနိုင်ရပါမယ်။");
  const sampleInterval = Math.max(2, Math.ceil(Number(durationSeconds) / 180));
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-scenes-"));
  try {
    const pattern = path.join(tempDir, "scene-%04d.jpg");
    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vf", "fps=1/" + sampleInterval + ",scale=512:-2:flags=fast_bilinear",
      "-frames:v", "180", "-q:v", "5", pattern
    ]);
    const files = (await readdir(tempDir)).filter(name => /^scene-\d{4}\.jpg$/u.test(name)).sort();
    if (files.length < cues.length) {
      throw new Error("Narration စာကြောင်း " + cues.length + " ကြောင်းအတွက် သီးခြား Video Scene " + files.length + " ခုသာ တွေ့ပါတယ်။ Scene ပြန်မပြစေရန် Export ကို ရပ်ထားပါတယ်။");
    }
    const scenes = [];
    const modelsUsed = new Set();
    for (let offset = 0; offset < files.length; offset += 6) {
      const batch = files.slice(offset, offset + 6);
      const parts = [{
        text: [
          "Describe the visible action in each numbered movie frame for a video recap editor.",
          "Be literal and concise: visible people, actions, objects, and setting only.",
          "Do not infer motives, dialogue, identities, or events outside the frame.",
          "Return JSON only: { scenes: [{ id: integer, description: string }] }.",
          "Frame timestamps in seconds: " + batch.map((name, index) => {
            const id = offset + index;
            return (id + 1) + "=" + (id * sampleInterval).toFixed(2);
          }).join(", ")
        ].join("\n")
      }];
      for (let index = 0; index < batch.length; index += 1) {
        const id = offset + index + 1;
        const bytes = await readFile(path.join(tempDir, batch[index]));
        parts.push({ text: "Frame " + id + " at " + ((id - 1) * sampleInterval).toFixed(2) + " seconds:" });
        parts.push({ inline_data: { mime_type: "image/jpeg", data: bytes.toString("base64") } });
      }
      const response = await askGemini(parts, apiKey, model);
      modelsUsed.add(response.model);
      const rows = Array.isArray(response.data.scenes) ? response.data.scenes : [];
      for (const row of rows) {
        const id = Number(row.id);
        const description = String(row.description || "").trim().slice(0, 500);
        if (!Number.isInteger(id) || id < 1 || id > files.length || !description) continue;
        scenes[id - 1] = {
          id: "scene-" + id,
          startSeconds: (id - 1) * sampleInterval,
          endSeconds: Math.min(Number(durationSeconds), id * sampleInterval),
          description
        };
      }
    }
    const usableScenes = scenes.filter(Boolean);
    if (usableScenes.length < cues.length) {
      throw new Error("Gemini က Scene " + usableScenes.length + " ခုကိုသာ အတည်ပြုနိုင်ပါတယ်။ မပြည့်စုံတဲ့မြင်ကွင်းနဲ့ Export မလုပ်ပါ။");
    }
    const matchPrompt = [
      "You are matching Burmese movie-recap narration to sampled visual scenes from the SAME source movie.",
      "For every narration cue choose exactly one scene whose visible action directly illustrates that cue.",
      "Respect story order: chosen scene indices must be strictly increasing.",
      "Never reuse a scene. Never choose a scene merely because it shares a character name.",
      "Do not infer unseen action. If no direct visual match exists, return sceneIndex -1.",
      "Return JSON only: { assignments: [{ cueIndex: integer, sceneIndex: integer, confidence: number, reason: string }] }.",
      "Narration cues: " + JSON.stringify(cues.map((cue, cueIndex) => ({ cueIndex, text: cue.text }))),
      "Chronological visual scenes: " + JSON.stringify(usableScenes.map((scene, sceneIndex) => ({ sceneIndex, startSeconds: scene.startSeconds, endSeconds: scene.endSeconds, description: scene.description })))
    ].join("\n");
    const matchResponse = await askGemini([{ text: matchPrompt }], apiKey, model);
    modelsUsed.add(matchResponse.model);
    const assignments = Array.isArray(matchResponse.data.assignments) ? matchResponse.data.assignments : [];
    if (assignments.length !== cues.length) throw new Error("Gemini က Narration စာကြောင်းအားလုံးအတွက် Scene ရွေးချယ်မှု မပြည့်စုံပါ။");
    const normalized = assignments.map((item, index) => {
      const cueIndex = Number(item.cueIndex);
      const sceneIndex = Number(item.sceneIndex);
      const confidence = Math.max(0, Math.min(1, Number(item.confidence) || 0));
      if (cueIndex !== index || !Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex >= usableScenes.length || confidence < 0.7) {
        throw new Error("Narration စာကြောင်း " + (index + 1) + " အတွက် ယုံကြည်စိတ်ချရတဲ့ ကိုက်ညီသော Scene မတွေ့ပါ။ မသက်ဆိုင်တဲ့ Scene ကို အစားမထိုးပါ။");
      }
      return { cueIndex, sceneIndex, confidence, reason: String(item.reason || "").slice(0, 240), scene: usableScenes[sceneIndex], cue: cues[index] };
    });
    for (let index = 1; index < normalized.length; index += 1) {
      if (normalized[index].sceneIndex <= normalized[index - 1].sceneIndex) {
        throw new Error("AI Scene ရွေးချယ်မှုတွင် Scene ထပ်ခြင်း သို့မဟုတ် မူရင်းအစဉ်ပြောင်းခြင်း တွေ့ရှိပါတယ်။ Export ကို ရပ်ထားပါတယ်။");
      }
    }
    return { model: [...modelsUsed].join(", "), sampleIntervalSeconds: sampleInterval, scenesAnalyzed: usableScenes.length, assignments: normalized };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
