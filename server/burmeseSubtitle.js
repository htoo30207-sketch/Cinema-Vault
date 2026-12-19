export function normalizeBurmeseSubtitleText(value) {
  return String(value ?? "").replace(/^\uFEFF/u, "").replace(/\r\n?/g, "\n").normalize("NFC");
}

export function getSubtitleFontFamily(value = "Noto Sans Myanmar") {
  return value === "Padauk" ? "Padauk" : "Noto Sans Myanmar";
}

export function getSubtitleFontSize(baseFontSize = 22, sizeLevel = "1L") {
  const base = Number(baseFontSize);
  const safeBase = Number.isFinite(base) ? Math.max(14, Math.min(42, Math.round(base))) : 22;
  return sizeLevel === "2L" ? Math.min(42, Math.round(safeBase * 1.5)) : safeBase;
}
