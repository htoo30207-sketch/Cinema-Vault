const EDGE_MYANMAR_VOICES = new Set(["my-MM-ThihaNeural", "my-MM-NilarNeural"]);

export function parseSpeakerCue(value) {
  const text = String(value || "").replace(/\r?\n/g, " ").trim();
  const match = text.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
  if (!match) return null;
  return { speaker: match[1].trim(), text: match[2].trim() };
}

export function stripSpeakerLabels(value) {
  return String(value || "").replace(/\r/g, "").split("\n").map(line => {
    const match = line.trim().match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    return match ? match[2].trim() : line.trim();
  }).join("");
}

export function resolveSpeakerVoice(speaker, mapping, defaultVoice = "my-MM-ThihaNeural") {
  return speaker && mapping?.[speaker] ? mapping[speaker] : defaultVoice;
}

export function validateSpeakerVoiceMap(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Speaker voice mapping must be an object.");
  const entries = Object.entries(value);
  if (entries.length > 50) throw new Error("A maximum of 50 speaker voice mappings is allowed.");
  const result = {};
  for (const [rawName, rawVoice] of entries) {
    const name = rawName.trim();
    if (!name || name.length > 40 || typeof rawVoice !== "string" || !EDGE_MYANMAR_VOICES.has(rawVoice)) {
      throw new Error("Speaker voice mapping must use a character name and Thiha or Nilar voice.");
    }
    result[name] = rawVoice;
  }
  return result;
}
