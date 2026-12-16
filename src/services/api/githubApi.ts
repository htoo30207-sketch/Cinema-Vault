import type { Movie } from "../../types/movie";
import type { RecapCollection } from "../../types/recap";
import type { ApiResult } from "../../types/api";
import { MOVIES_ENDPOINT, RECAPS_ENDPOINT } from "./endpoints";
async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`Data request failed (${response.status})`);
  return response.json() as Promise<T>;
}
export async function getMovies(): Promise<ApiResult<Movie[]>> {
  const data = await readJson<Movie[]>(MOVIES_ENDPOINT);
  return { data, source: MOVIES_ENDPOINT.startsWith("/data/") ? "local" : "github" };
}
export async function getRecaps(): Promise<ApiResult<RecapCollection[]>> {
  const data = await readJson<RecapCollection[]>(RECAPS_ENDPOINT);
  return { data, source: RECAPS_ENDPOINT.startsWith("/data/") ? "local" : "github" };
}