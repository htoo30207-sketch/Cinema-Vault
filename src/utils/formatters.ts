export function formatYear(year?: number): string {
  return year ? String(year) : "Year unknown";
}
export function formatDuration(duration?: string): string {
  return duration?.trim() || "Duration unavailable";
}
export function formatRating(rating?: number): string {
  return typeof rating === "number" ? rating.toFixed(1) : "—";
}