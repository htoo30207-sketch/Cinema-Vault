export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

function timestampToMs(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  const match = normalized.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const fraction = Number((match[4] + "00").slice(0, 3));
  if (minutes > 59 || seconds > 59) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction;
}

export function parseSubtitleFile(input: string): SubtitleCue[] {
  const source = input.replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  if (!source) return [];

  const blocks = source.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const rows = block.split("\n").map(row => row.trim()).filter(Boolean);
    const timeIndex = rows.findIndex(row => row.includes("-->"));
    if (timeIndex < 0) continue;
    const timeMatch = rows[timeIndex].match(/(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/);
    if (!timeMatch) continue;
    const [startValue, endValue] = timeMatch[0].split("-->").map(value => value.trim());
    const startMs = timestampToMs(startValue);
    const endMs = timestampToMs(endValue);
    const textRows = rows.slice(timeIndex + 1).filter(row => !/^\{\\an\d+\}$/.test(row));
    const cueText = textRows.join(" ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    if (startMs === null || endMs === null || endMs <= startMs || !cueText) continue;
    cues.push({ id: cues.length + 1, startMs, endMs, text: cueText });
  }
  return cues;
}

export function formatSubtitleTime(milliseconds: number): string {
  const safe = Math.max(0, Math.floor(milliseconds));
  const hours = Math.floor(safe / 3600000).toString().padStart(2, "0");
  const minutes = Math.floor((safe % 3600000) / 60000).toString().padStart(2, "0");
  const seconds = Math.floor((safe % 60000) / 1000).toString().padStart(2, "0");
  const millis = (safe % 1000).toString().padStart(3, "0");
  return `${hours}:${minutes}:${seconds},${millis}`;
}

export function cuesToSrt(cues: SubtitleCue[]): string {
  return cues.map((cue, index) => `${index + 1}\n${formatSubtitleTime(cue.startMs)} --> ${formatSubtitleTime(cue.endMs)}\n${cue.text}`).join("\n\n");
}
