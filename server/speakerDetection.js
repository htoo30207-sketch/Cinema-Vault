import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(stderr || command + " failed.")));
  });
}

function parseJson(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/u, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Speaker analysis returned invalid JSON.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function splitNarrationLines(value) {
  const sourceLines = String(value || "").replace(/\r/g, "").split(/\n+/u).map(line => line.trim()).filter(Boolean);
  return sourceLines.flatMap(line => {
    const match = line.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    const prefix = match ? match[1].trim() + ": " : "";
    const body = match ? match[2].trim() : line;
    return body.split(/(?<=[။!?])\s*/u).map(sentence => sentence.trim()).filter(Boolean).map(sentence => prefix + sentence);
  });
}

export async function detectSpeakerGenders(videoPath, narrationText = "") {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Auto Speaker Detection အတွက် Railway Variables ထဲတွင် GEMINI_API_KEY လိုအပ်ပါတယ်။");
  const model = process.env.GEMINI_SPEAKER_MODEL || "gemini-3.5-flash-lite";
  const chunkSeconds = 60;
  const narrationLines = splitNarrationLines(narrationText);
  if (!narrationLines.length) throw new Error("Auto Speaker Detection မလုပ်မီ Storytelling မြန်မာစာသားကို ထည့်ပါ။");
  if (narrationLines.length > 200) throw new Error("Storytelling စာကြောင်း ၂၀၀ ထက် မကျော်ရပါ။");
  const numberedScript = narrationLines.map((line, index) => (index + 1) + ". " + line).join("\n");
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-speaker-"));
  try {
    const pattern = path.join(tempDir, "audio-%04d.wav");
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
      "-f", "segment", "-segment_time", String(chunkSeconds), "-reset_timestamps", "1", pattern]);
    const files = (await readdir(tempDir)).filter(name => /^audio-\d{4}\.wav$/u.test(name)).sort();
    if (!files.length) throw new Error("ဗီဒီယိုထဲတွင် စကားပြောအသံ မတွေ့ပါ။");
    if (files.length > 60) throw new Error("Auto Speaker Detection သည် ဗီဒီယို မိနစ် ၆၀ အထိသာ စစ်ဆေးနိုင်ပါတယ်။");
    const detected = [];
    const cueMatches = new Map();
    for (let index = 0; index < files.length; index += 1) {
      const bytes = await readFile(path.join(tempDir, files[index]));
      const prompt = [
        "Analyze the audio and identify every distinct audible speaking turn.",
        "For each turn, estimate perceived voice gender from vocal acoustics only: male, female, or unknown. Do not infer gender from words, names, roles, or stereotypes.",
        "The numbered Burmese text below is rewritten movie-recap narration, not necessarily a verbatim transcript:",
        numberedScript,
        "Assign a narration line to a source speaker ONLY when its meaning clearly corresponds to a specific spoken moment in this audio clip and the speaker can be matched to that audible turn. Rewritten summaries, narrator exposition, uncertain matches, and lines with no corresponding dialogue MUST be omitted; they use default voice.",
        "Never assign a voice just because a character is mentioned. cueIndex is zero-based. Return valid JSON only with a segments array and a cueAssignments array. Each cue assignment must include cueIndex, start, end, gender, confidence, and matchType set to clear.",
        "All times are seconds relative to this audio clip. Include speech only, not music or sound effects. Do not invent speakers or matches."
      ].join(" ");
      const requestBody = JSON.stringify({
        model,
        store: false,
        input: [
          { type: "text", text: prompt },
          { type: "audio", mime_type: "audio/wav", data: bytes.toString("base64") }
        ],
        response_format: [{
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              segments: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    start: { type: "number" },
                    end: { type: "number" },
                    gender: { type: "string", enum: ["male", "female", "unknown"] },
                    confidence: { type: "number" }
                  },
                  required: ["start", "end", "gender", "confidence"]
                }
              },
              cueAssignments: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    cueIndex: { type: "integer" },
                    start: { type: "number" },
                    end: { type: "number" },
                    gender: { type: "string", enum: ["male", "female", "unknown"] },
                    confidence: { type: "number" },
                    matchType: { type: "string", enum: ["clear"] }
                  },
                  required: ["cueIndex", "start", "end", "gender", "confidence", "matchType"]
                }
              }
            },
            required: ["segments", "cueAssignments"]
          }
        }]
      });
      let response;
      let payload = {};
      const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
            method: "POST",
            headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
            body: requestBody,
            signal: AbortSignal.timeout(120000)
          });
          payload = await response.json().catch(() => ({}));
          if (response.ok) break;
          if (!retryableStatuses.has(response.status) || attempt === 3) {
            throw new Error("Gemini Speaker Detection (" + response.status + "): " + (payload?.error?.message || payload?.message || "Interactions API request failed."));
          }
        } catch (error) {
          if (error?.name === "AbortError" || error?.name === "TimeoutError") {
            if (attempt === 3) throw new Error("Gemini Speaker Detection timed out after 4 attempts. ခဏစောင့်ပြီး ထပ်စမ်းကြည့်ပါ။");
          } else if (error?.message?.startsWith("Gemini Speaker Detection (")) {
            throw error;
          } else if (attempt === 3) {
            throw error;
          }
        }
        const delayMs = Math.min(8000, 2000 * (2 ** attempt)) + Math.floor(Math.random() * 500);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      if (payload?.status && !["completed", "succeeded"].includes(payload.status)) {
        throw new Error("Gemini Speaker Detection: interaction status " + payload.status + ".");
      }
      const raw = (payload?.steps || [])
        .filter(step => step?.type === "model_output")
        .flatMap(step => Array.isArray(step?.content) ? step.content : [])
        .filter(item => item?.type === "text")
        .map(item => item.text || "")
        .join("");
      const parsed = parseJson(raw);
      const list = Array.isArray(parsed?.segments) ? parsed.segments : [];
      for (const item of list) {
        const start = Number(item?.start), end = Number(item?.end);
        const gender = ["male", "female", "unknown"].includes(item?.gender) ? item.gender : "unknown";
        const confidence = Math.max(0, Math.min(1, Number(item?.confidence) || 0));
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0 || start > chunkSeconds + 1) continue;
        detected.push({
          startMs: Math.round((index * chunkSeconds + start) * 1000),
          endMs: Math.round((index * chunkSeconds + Math.min(end, chunkSeconds)) * 1000),
          gender,
          confidence,
          voice: confidence >= 0.65 && gender === "male" ? "my-MM-ThihaNeural" :
            confidence >= 0.65 && gender === "female" ? "my-MM-NilarNeural" : null
        });
      }
      const assignments = Array.isArray(parsed?.cueAssignments) ? parsed.cueAssignments : [];
        for (const item of assignments) {
          const cueIndex = Number(item?.cueIndex);
          const start = Number(item?.start), end = Number(item?.end);
          const confidence = Math.max(0, Math.min(1, Number(item?.confidence) || 0));
          const gender = ["male", "female"].includes(item?.gender) ? item.gender : "unknown";
          if (!Number.isInteger(cueIndex) || cueIndex < 0 || cueIndex >= narrationLines.length ||
              !Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
              start < 0 || start > chunkSeconds + 1 || confidence < 0.75 ||
              gender === "unknown" || item?.matchType !== "clear") continue;
          const assignment = {
            cueIndex,
            startMs: Math.round((index * chunkSeconds + start) * 1000),
            endMs: Math.round((index * chunkSeconds + Math.min(end, chunkSeconds)) * 1000),
            voice: gender === "male" ? "my-MM-ThihaNeural" : "my-MM-NilarNeural",
            confidence
          };
          const previous = cueMatches.get(cueIndex);
          if (!previous || assignment.confidence > previous.confidence) cueMatches.set(cueIndex, assignment);
        }
    }

    return {
      model,
      segments: detected.sort((a, b) => a.startMs - b.startMs),
      cueAssignments: [...cueMatches.values()].sort((a, b) => a.cueIndex - b.cueIndex),
      narrationLineCount: narrationLines.length,
      note: "Only clear meaning-matched source dialogue receives an automatic character voice. Narration and uncertain matches use the default voice."
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
