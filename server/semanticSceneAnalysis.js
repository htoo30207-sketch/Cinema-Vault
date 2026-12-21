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
    child.stderr.on("data", chunk => { stderr += chunk.toString(); });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr);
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

export function splitGroqVisionParts(parts, maxImages = 3) {
  const baseText = parts.find(part => typeof part.text === "string")?.text || "";
  const groups = [];
  let current = [];
  let imageCount = 0;
  let pendingText = "";
  for (const part of parts) {
    if (typeof part.text === "string") {
      if (part.text !== baseText) pendingText += (pendingText ? "\n" : "") + part.text;
      continue;
    }
    if (!part.inline_data?.data) continue;
    if (imageCount >= maxImages) {
      groups.push(current);
      current = [];
      imageCount = 0;
    }
    if (!imageCount) current.push({ type: "text", text: baseText });
    if (pendingText) current.push({ type: "text", text: pendingText });
    pendingText = "";
    current.push({
      type: "image_url",
      image_url: { url: "data:" + (part.inline_data.mime_type || "image/jpeg") + ";base64," + part.inline_data.data }
    });
    imageCount += 1;
  }
  if (current.length) groups.push(current);
  if (!groups.length) groups.push([{ type: "text", text: baseText || parts.map(part => part.text || "").join("\n") }]);
  return groups;
}

async function askGroq(parts) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY မရှိပါ။");
  const model = process.env.GROQ_SCENE_MODEL || "qwen/qwen3.8-27b";
  const groups = splitGroqVisionParts(parts, 3);
  const merged = {};
  for (const content of groups) {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content }],
        temperature: 0,
        response_format: { type: "json_object" },
        max_tokens: 8192
      }),
      signal: AbortSignal.timeout(120000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error("Groq Scene Analysis (" + response.status + "): " + (payload?.error?.message || "Request failed."));
    }
    const raw = payload?.choices?.[0]?.message?.content || "";
    const data = parseModelJson(raw);
    for (const [key, value] of Object.entries(data)) {
      if (Array.isArray(value)) merged[key] = [...(merged[key] || []), ...value];
      else merged[key] = value;
    }
  }
  console.info("[semantic-scene-sync] Scene analysis succeeded with Groq model", model);
  return { data: merged, model: "Groq/" + model };
}

async function askGemini(parts, apiKey, primaryModel) {
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  const maxAttempts = 2;
  let lastError = null;
  const model = primaryModel;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
        {
          method: "POST",
          headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 8192 }
          }),
          signal: AbortSignal.timeout(120000)
        }
      );
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 1200 * attempt));
        continue;
      }
      break;
    }

    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      const raw = (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
      console.info("[semantic-scene-sync] Scene analysis succeeded with Gemini model", model);
      return { data: parseModelJson(raw), model: "Gemini/" + model };
    }

    const detail = payload?.error?.message || "Request failed.";
    lastError = new Error("Gemini Scene Analysis (" + response.status + "): " + detail);
    if (!retryableStatuses.has(response.status) || attempt === maxAttempts) break;
    const retryAfter = Number(response.headers.get("retry-after"));
    const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(10000, retryAfter * 1000)
      : 1200 * attempt;
    console.warn("[semantic-scene-sync] Gemini returned", response.status, "- retrying", attempt, "of", maxAttempts);
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }

  // Gemini quota/rate-limit and temporary service errors automatically fall
  // back to Groq Vision. Groq accepts at most three images per request.
  if (retryableStatuses.has(Number(String(lastError?.message || "").match(/\((\d{3})\)/)?.[1])) || lastError?.name === "TimeoutError" || lastError?.name === "TypeError") {
    console.warn("[semantic-scene-sync] Gemini unavailable; switching to Groq Vision.");
    try {
      return await askGroq(parts);
    } catch (groqError) {
      throw new Error((lastError?.message || "Gemini request failed.") + " | Groq fallback failed: " + groqError.message);
    }
  }
  throw lastError || new Error("Gemini Scene Analysis failed.");
}

export function selectUniqueBestAssignments(candidateRows, cueCount, sceneCount) {
  if (!Array.isArray(candidateRows) || candidateRows.length !== cueCount) {
    throw new Error("AI က Narration စာကြောင်းအားလုံးအတွက် Scene candidate မပေးနိုင်ပါ။");
  }

  const optionsByCue = Array.from({ length: cueCount }, (_, cueIndex) => {
    const row = candidateRows.find(item => Number(item.cueIndex) === cueIndex);
    if (!row || !Array.isArray(row.matches)) return new Map();
    const bestByScene = new Map();
    for (const match of row.matches) {
      const sceneIndex = Number(match.sceneIndex);
      const confidence = Number(match.confidence);
      if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex >= sceneCount) continue;
      if (!Number.isFinite(confidence) || confidence < 0.55 || confidence > 1) continue;
      const previous = bestByScene.get(sceneIndex);
      if (!previous || confidence > previous.confidence) {
        bestByScene.set(sceneIndex, {
          sceneIndex,
          confidence,
          reason: String(match.reason || "").slice(0, 240)
        });
      }
    }
    return bestByScene;
  });

  if (sceneCount < cueCount) {
    throw new Error("Narration အပိုင်း " + cueCount + " ပိုင်းရှိပေမဲ့ ထပ်မသုံးဘဲ ရွေးနိုင်မယ့် Video Scene " + sceneCount + " ခုသာရှိပါတယ်။");
  }

  // Maximum-weight bipartite assignment. Narration cue order is preserved in
  // the returned array, but selected source-video timestamps may move forward
  // or backward freely. A source scene can be assigned to only one cue.
  // Hungarian algorithm (rows <= columns), minimizing 1-confidence.
  const n = cueCount;
  const m = sceneCount;
  const BIG = 1e6;
  const u = Array(n + 1).fill(0);
  const v = Array(m + 1).fill(0);
  const p = Array(m + 1).fill(0);
  const way = Array(m + 1).fill(0);

  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(m + 1).fill(BIG);
    const used = Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = BIG;
      let j1 = 0;
      for (let j = 1; j <= m; j += 1) {
        if (used[j]) continue;
        const match = optionsByCue[i0 - 1].get(j - 1);
        const cost = match ? 1 - match.confidence : BIG;
        const cur = cost - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      if (delta >= BIG / 2) break;
      for (let j = 0; j <= m; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    if (j0 === 0 || p[j0] !== 0) {
      throw new Error("Narration အားလုံးအတွက် မတူညီတဲ့ Scene များကို မရွေးနိုင်ပါ။");
    }
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const sceneForCue = Array(n).fill(-1);
  for (let j = 1; j <= m; j += 1) {
    if (p[j] > 0) sceneForCue[p[j] - 1] = j - 1;
  }

  const selected = sceneForCue.map((sceneIndex, cueIndex) => {
    const match = optionsByCue[cueIndex].get(sceneIndex);
    if (!match) {
      throw new Error("Narration အပိုင်း " + (cueIndex + 1) + " အတွက် အကြောင်းအရာနဲ့ တိုက်ရိုက်ကိုက်ညီတဲ့ သီးခြား Scene မတွေ့ပါ။");
    }
    return { cueIndex, ...match };
  });
  return selected;
}

/**
 * Detects actual shot boundaries instead of treating every one-second frame as a new scene.
 * Each narration cue receives the strongest visually grounded unique shot; source-video
 * chronology is deliberately ignored, and a shot can never be assigned twice.
 */
export async function analyzeNarrationSceneMatches(videoPath, narrationText, durationSeconds) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Scene Sync အတွက် GEMINI_API_KEY လိုအပ်ပါတယ်။");
  const model = process.env.GEMINI_SCENE_MODEL || process.env.GEMINI_OCR_MODEL || "gemini-3.5-flash-lite";
  const cues = splitNarrationIntoCues(narrationText);
  if (!cues.length || cues.length > 200) throw new Error("Narration ကို စာကြောင်း ၁ မှ ၂၀၀ အတွင်း ခွဲနိုင်ရပါမယ်။");
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-scenes-"));
  try {
    const pattern = path.join(tempDir, "scene-%04d.jpg");
    // Keep only actual visual cuts. Adjacent frames from one continuous shot
    // are therefore never treated as separate scenes that can be reused.
    const ffmpegLog = await run("ffmpeg", [
      "-hide_banner", "-loglevel", "info", "-nostdin", "-y", "-i", videoPath,
      "-vf", "select='eq(n,0)+gt(scene,0.30)',scale=512:-2:flags=fast_bilinear,showinfo",
      "-fps_mode", "vfr", "-frames:v", "180", "-q:v", "5", pattern
    ]);
    const sceneTimestamps = [...String(ffmpegLog).matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/gu)]
      .map(match => Number(match[1]));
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
            return (id + 1) + "=" + Number(sceneTimestamps[id] ?? id).toFixed(2);
          }).join(", ")
        ].join("\n")
      }];
      for (let index = 0; index < batch.length; index += 1) {
        const id = offset + index + 1;
        const bytes = await readFile(path.join(tempDir, batch[index]));
        parts.push({ text: "Frame " + id + " at " + Number(sceneTimestamps[id - 1] ?? (id - 1)).toFixed(2) + " seconds:" });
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
          startSeconds: Number(sceneTimestamps[id - 1] ?? (id - 1)),
          endSeconds: Math.min(Number(durationSeconds), Number(sceneTimestamps[id] ?? durationSeconds)),
          description
        };
      }
    }
    const usableScenes = scenes.filter(Boolean);
    if (usableScenes.length < cues.length) {
      throw new Error("Gemini က Scene " + usableScenes.length + " ခုကိုသာ အတည်ပြုနိုင်ပါတယ်။ မပြည့်စုံတဲ့မြင်ကွင်းနဲ့ Export မလုပ်ပါ။");
    }
    const candidateRowsByCue = new Map();
    const cueBatchSize = 4;
    const allSceneEvidence = JSON.stringify(usableScenes.map((scene, sceneIndex) => ({
      sceneIndex,
      startSeconds: scene.startSeconds,
      endSeconds: scene.endSeconds,
      visibleEvidence: scene.description
    })));
    const requestCandidates = async (cueBatch, cueOffset, provider = "gemini") => {
      const matchPrompt = [
        "You are a strict visual-grounding judge for Burmese movie-recap narration and the SAME source movie.",
        "For EVERY narration cue listed below, return one candidate object, even when no scene is a valid match. If uncertain, return matches: [].",
        "Return up to 12 distinct candidate scenes per cue, ranked by direct visual relevance. Include alternative scenes so a global one-to-one assignment can avoid collisions. Match the actual visible event/action and its objects, not merely a shared character, location, mood, or genre.",
        "A scene is valid only when its visible evidence directly supports the narrated event. Never infer off-screen actions, motives, dialogue, identities, or future events.",
        "Score each candidate from 0.00 to 1.00. Use >=0.55 only when the visible action or objects reasonably support the narration; use lower scores only as weak alternatives.",
        "Source-video order is irrelevant. Choose by semantic relevance only; do not impose chronology.",
        "Return exactly one entry for every cueIndex supplied. Return JSON only: { candidates: [{ cueIndex: integer, matches: [{ sceneIndex: integer, confidence: number, reason: string }] }] }.",
        "Narration cues: " + JSON.stringify(cueBatch.map((cue, localIndex) => ({ cueIndex: cueOffset + localIndex, text: cue.text }))),
        "Visual moments: " + allSceneEvidence
      ].join("\n");
      const response = provider === "groq"
        ? await askGroq([{ text: matchPrompt }])
        : await askGemini([{ text: matchPrompt }], apiKey, model);
      modelsUsed.add(response.model);
      const rows = Array.isArray(response.data.candidates) ? response.data.candidates : [];
      for (const row of rows) {
        const cueIndex = Number(row.cueIndex);
        if (Number.isInteger(cueIndex) && cueIndex >= cueOffset && cueIndex < cueOffset + cueBatch.length) {
          const incoming = Array.isArray(row.matches) ? row.matches : [];
          const previous = candidateRowsByCue.get(cueIndex)?.matches || [];
          const byScene = new Map();
          for (const match of [...previous, ...incoming]) {
            const sceneIndex = Number(match.sceneIndex);
            const confidence = Number(match.confidence);
            if (!Number.isInteger(sceneIndex) || sceneIndex < 0 || sceneIndex >= usableScenes.length) continue;
            if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
            const oldMatch = byScene.get(sceneIndex);
            if (!oldMatch || confidence > Number(oldMatch.confidence)) byScene.set(sceneIndex, match);
          }
          candidateRowsByCue.set(cueIndex, { cueIndex, matches: [...byScene.values()] });
        }
      }
    };

    for (let cueOffset = 0; cueOffset < cues.length; cueOffset += cueBatchSize) {
      await requestCandidates(cues.slice(cueOffset, cueOffset + cueBatchSize), cueOffset);
    }

    // Retry missing/omitted cues individually instead of failing the whole
    // narration because a multi-cue model response was truncated or incomplete.
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const row = candidateRowsByCue.get(cueIndex);
      if (!row || !row.matches.length) {
        await requestCandidates([cues[cueIndex]], cueIndex);
      }
    }

    let candidateRows = Array.from({ length: cues.length }, (_, cueIndex) =>
      candidateRowsByCue.get(cueIndex) || { cueIndex, matches: [] }
    );
    let selected;
    try {
      selected = selectUniqueBestAssignments(candidateRows, cues.length, usableScenes.length);
    } catch (initialAssignmentError) {
      // The first batched answer may give several cues the same few top scenes.
      // Re-query every cue independently for a wider alternative list, then run
      // the global one-to-one optimizer again. This preserves no-reuse while
      // avoiding a false failure caused by truncated/top-ranked-only candidates.
      console.warn("[semantic-scene-sync] Initial unique assignment incomplete; retrying each cue with expanded alternatives:", initialAssignmentError.message);
      for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
        await requestCandidates([cues[cueIndex]], cueIndex);
      }
      candidateRows = Array.from({ length: cues.length }, (_, cueIndex) =>
        candidateRowsByCue.get(cueIndex) || { cueIndex, matches: [] }
      );
      // A successful Gemini response can still omit visually relevant alternatives.
      // Ask Groq to independently score only cues that still lack a grounded option,
      // then MERGE (never replace) both providers' candidates before unique assignment.
      const weakCueIndexes = candidateRows
        .filter(row => !row.matches.some(match => Number(match.confidence) >= 0.55))
        .map(row => row.cueIndex);
      if (weakCueIndexes.length && process.env.GROQ_API_KEY) {
        console.info("[semantic-scene-sync] Cross-checking", weakCueIndexes.length, "weak narration cues with Groq Vision.");
        for (const cueIndex of weakCueIndexes) {
          try {
            await requestCandidates([cues[cueIndex]], cueIndex, "groq");
          } catch (error) {
            console.warn("[semantic-scene-sync] Groq candidate cross-check failed for cue", cueIndex + 1, error.message);
          }
        }
      }
      candidateRows = Array.from({ length: cues.length }, (_, cueIndex) =>
        candidateRowsByCue.get(cueIndex) || { cueIndex, matches: [] }
      );
      try {
        selected = selectUniqueBestAssignments(candidateRows, cues.length, usableScenes.length);
      } catch (expandedAssignmentError) {
        const missing = candidateRows
          .filter(row => !row.matches.some(match => Number(match.confidence) >= 0.55))
          .map(row => row.cueIndex + 1);
        const detail = missing.length
          ? " ကိုက်ညီမှုအထောက်အထားမလုံလောက်သော Narration စာကြောင်း: " + missing.join(", ") + "."
          : " မတူညီသော Scene များအဖြစ် တစ်ခုချင်းစီ ခွဲရွေးရန် Candidate မလုံလောက်ပါ။";
        throw new Error("Scene Matching ကို ထပ်မံရှာဖွေပြီးသော်လည်း Narration အားလုံးအတွက် သီးခြားကိုက်ညီသော Scene မရရှိပါ။" + detail);
      }
    }
    const normalized = selected.map((item, index) => ({
      cueIndex: index,
      sceneIndex: item.sceneIndex,
      confidence: item.confidence,
      reason: item.reason,
      scene: usableScenes[item.sceneIndex],
      cue: cues[index]
    }));
    return { model: [...modelsUsed].join(", "), matchingMode: "best-semantic-unique-shot-no-chronology", scenesAnalyzed: usableScenes.length, assignments: normalized };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
