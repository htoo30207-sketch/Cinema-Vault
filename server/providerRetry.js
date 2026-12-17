const MIN_RETRY_DELAY_MS = 5000;
const MAX_RETRY_DELAY_MS = 15 * 60 * 1000;

function clampRetryDelay(value) {
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(MIN_RETRY_DELAY_MS, Math.round(value)));
}

export function getProviderRetryDelayMs(status, detail = "", retryAfter = "", attempt = 1) {
  if (status !== 429) return Math.max(0, Number(attempt) || 1) * 2000;

  const header = String(retryAfter || "").trim();
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return clampRetryDelay(seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return clampRetryDelay(date - Date.now());
  }

  // Groq may report compound delays such as "try again in 7m34.8s".
  const match = String(detail || "").match(/try again in\\s+(?:(\\d+(?:\\.\\d+)?)h)?\\s*(?:(\\d+(?:\\.\\d+)?)m)?\\s*(?:(\\d+(?:\\.\\d+)?)s)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
    return clampRetryDelay(seconds * 1000 + 1000);
  }

  return clampRetryDelay((Math.max(1, Number(attempt) || 1)) * 15000);
}
