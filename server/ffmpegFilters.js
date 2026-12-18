export function joinFilterChain(filters) {
  const parts = (Array.isArray(filters) ? filters : [filters])
    .flat(Infinity)
    .map(value => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  return parts.join(",");
}

export function joinFilterGraph(parts) {
  const graphParts = (Array.isArray(parts) ? parts : [parts])
    .map(value => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  const graph = graphParts.join(";");
  if (!graph || /(^|[,;])\s*(?=[,;]|$)/.test(graph)) {
    throw new Error("Invalid FFmpeg filter graph: empty filter component detected.");
  }
  return graph;
}
