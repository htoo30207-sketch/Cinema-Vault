const envBase = import.meta.env.VITE_GITHUB_DATA_BASE_URL?.trim();
export const DATA_BASE_URL = (envBase || "").replace(/\/$/, "");
export const MOVIES_ENDPOINT = DATA_BASE_URL ? `${DATA_BASE_URL}/movies.json` : "/data/movies.json";
export const RECAPS_ENDPOINT = DATA_BASE_URL ? `${DATA_BASE_URL}/recaps.json` : "/data/recaps.json";