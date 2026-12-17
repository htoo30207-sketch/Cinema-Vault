const configuredBase = import.meta.env.VITE_GITHUB_DATA_BASE_URL?.trim();
const productionBase = "https://raw.githubusercontent.com/htoo30207-sketch/Cinema-Vault/main/data";
export const DATA_BASE_URL = (configuredBase || (import.meta.env.PROD ? productionBase : "")).replace(/\/$/, "");
export const MOVIES_ENDPOINT = import.meta.env.PROD ? "/api/catalog/movies" : (DATA_BASE_URL ? `${DATA_BASE_URL}/movies.json` : "/data/movies.json");
export const RECAPS_ENDPOINT = import.meta.env.PROD ? "/api/catalog/recaps" : (DATA_BASE_URL ? `${DATA_BASE_URL}/recaps.json` : "/data/recaps.json");
