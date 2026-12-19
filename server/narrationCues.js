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
  const lines = [];
  for (const sourceLine of sourceLines) {
    const speakerMatch = sourceLine.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    const speakerPrefix = speakerMatch ? speakerMatch[1].trim() + ": " : "";
    const body = speakerMatch ? speakerMatch[2].trim() : sourceLine;
    const sentences = body.split(/(?<=[။!?])\s*/u).map(value => value.trim()).filter(Boolean);
    for (const sentence of sentences) {
      const clauses = sentence.length <= 450 ? [sentence] : sentence.split(/(?<=၊)\s*/u).filter(Boolean);
      let current = "";
      for (const clause of clauses) {
        if ((current + clause).length <= 450) {
          current += clause;
          continue;
        }
        if (current.trim()) lines.push(speakerPrefix + current.trim());
        current = "";
        const chars = Array.from(clause);
        while (chars.length > 450) {
          lines.push(speakerPrefix + chars.splice(0, 450).join(""));
        }
        current = chars.join("");
      }
      if (current.trim()) lines.push(speakerPrefix + current.trim());
    }
  }
  if (lines.length > 200) return [];
  return lines.map((text, index) => ({ id: index + 1, text }));
}
