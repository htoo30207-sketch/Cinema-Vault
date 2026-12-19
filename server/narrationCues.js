export function cleanNarrationForSubtitles(source) {
  return String(source || "")
    .replace(/\r/g, "")
    .split("\n")
    .filter(line => !/^\s*\[(?:CHECK|CAST|WHO|END)\b/i.test(line))
    .map(line => line
      .replace(/^\s*\[\d+\]\s*/u, "")
      .replace(/^\s*L\d+\s+/u, "")
      .trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

export function splitNarrationIntoCues(source) {
  const normalized = cleanNarrationForSubtitles(source);
  if (!normalized) return [];
  const sourceLines = normalized.split(/\n+/u).map(line => line.trim()).filter(Boolean);
  const cues = [];
  const segmenter = new Intl.Segmenter("my", { granularity: "grapheme" });
  const maxGraphemes = 42;
  for (const sourceLine of sourceLines) {
    const speakerMatch = sourceLine.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    const prefix = speakerMatch ? speakerMatch[1].trim() + ": " : "";
    const body = speakerMatch ? speakerMatch[2].trim() : sourceLine;
    const sentences = body.split(/(?<=[။!?])\s*/u).map(value => value.trim()).filter(Boolean);
    for (const sentence of sentences) {
      let remaining = Array.from(segmenter.segment(sentence), part => part.segment);
      while (remaining.length) {
        if (remaining.length <= maxGraphemes) {
          const text = remaining.join("").trim();
          if (text) cues.push(prefix + text);
          break;
        }
        let breakAt = -1;
        const minBreak = Math.max(22, maxGraphemes - 14);
        for (let i = maxGraphemes; i >= minBreak; i -= 1) {
          if (/^[\s၊။!?]$/u.test(remaining[i - 1])) { breakAt = i; break; }
        }
        if (breakAt < 0) {
          for (let i = maxGraphemes; i >= minBreak; i -= 1) {
            if (/^[\s]$/u.test(remaining[i - 1])) { breakAt = i; break; }
          }
        }
        if (breakAt < 0) breakAt = maxGraphemes;
        const part = remaining.splice(0, breakAt).join("").trim();
        if (part) cues.push(prefix + part);
        while (remaining.length && /^[\s၊]$/u.test(remaining[0])) remaining.shift();
      }
    }
  }
  if (cues.length > 400) return [];
  return cues.map((text, index) => ({ id: index + 1, text }));
}
