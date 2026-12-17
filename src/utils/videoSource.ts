export type VideoSource =
  | { kind: "direct"; url: string }
  | { kind: "embed"; url: string; provider: "YouTube" | "Bilibili" }
  | { kind: "unsupported"; url: string };

function safeUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function resolveVideoSource(value: string): VideoSource {
  const url = safeUrl(value);
  if (!url) return { kind: "unsupported", url: value };

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be" || host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    let videoId = "";
    if (host === "youtu.be") videoId = url.pathname.split("/").filter(Boolean)[0] || "";
    else if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
    else if (/^\/(embed|shorts|live)\//.test(url.pathname)) videoId = url.pathname.split("/")[2] || "";
    if (/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      return { kind: "embed", provider: "YouTube", url: `https://www.youtube-nocookie.com/embed/${videoId}` };
    }
  }

  if (host === "bilibili.com" || host.endsWith(".bilibili.com")) {
    const match = url.pathname.match(/\/video\/(BV[a-zA-Z0-9]+)/);
    if (match) {
      const page = Math.max(1, Number(url.searchParams.get("p") || 1));
      return { kind: "embed", provider: "Bilibili", url: `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(match[1])}&page=${page}&high_quality=1&danmaku=0` };
    }
  }

  if (/\.(mp4|webm|mov|m4v|m3u8)(?:$)/i.test(url.pathname)) return { kind: "direct", url: url.href };
  return { kind: "unsupported", url: url.href };
}
