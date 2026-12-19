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
  const cleaned = String(text || "").trim().replace(/^\`\`\`(?:json)?/i, "").replace(/\`\`\`$/u, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Speaker analysis returned invalid JSON.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

export async function detectSpeakerGenders(videoPath) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Auto Speaker Detection အတွက် Railway Variables ထဲတွင် GEMINI_API_KEY လိုအပ်ပါတယ်။");
  const model = process.env.GEMINI_SPEAKER_MODEL || "gemini-2.5-flash";
  const chunkSeconds = 20;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cinema-vault-speaker-"));
  try {
    const pattern = path.join(tempDir, "audio-%04d.wav");
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", videoPath,
      "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
      "-f", "segment", "-segment_time", String(chunkSeconds), "-reset_timestamps", "1", pattern]);
    const files = (await readdir(tempDir)).filter(name => /^audio-\\d{4}\\.wav$/u.test(name)).sort();
    if (!files.length) throw new Error("ဗီဒီယိုထဲတွင် စကားပြောအသံ မတွေ့ပါ။");
    if (files.length > 90) throw new Error("Auto Speaker Detection သည် ဗီဒီယို မိနစ် ၃၀ အထိသာ စစ်ဆေးနိုင်ပါတယ်။");
    const detected = [];
    for (let index = 0; index < files.length; index += 1) {
      const bytes = await readFile(path.join(tempDir, files[index]));
      const prompt = [
        "Analyze the audio and identify every distinct audible speaking turn.",
        "For each turn, estimate perceived voice gender from vocal acoustics only: male, female, or unknown. Do not infer gender from words, names, roles, or stereotypes.",
        "Return ONLY JSON: { \"segments\": [{\"start\":0.0,\"end\":1.2,\"gender\":\"male|female|unknown\",\"confidence\":0.0}] }.",
        "Times are seconds relative to this audio clip. Include speech only, not music or sound effects. Use unknown and low confidence when uncertain. Do not invent speakers."
      ].join(" ");
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: "audio/wav", data: bytes.toString("base64") } }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json", maxOutputTokens: 2048 }
        }),
        signal: AbortSignal.timeout(120000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error("Gemini Speaker Detection (" + response.status + "): " + (payload?.error?.message || "Request failed."));
      const raw = (payload?.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("");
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
    }
    return {
      model,
      segments: detected.sort((a, b) => a.startMs - b.startMs),
      note: "Voice gender is an AI estimate. Low-confidence or unknown segments are left on the default voice."
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
