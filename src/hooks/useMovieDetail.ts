import { useEffect, useState } from "react";
import type { RecapEpisode } from "../types/recap";
import { getRecaps } from "../services/api/githubApi";
export function useMovieDetail(movieId?: string) {
  const [episodes, setEpisodes] = useState<RecapEpisode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getRecaps().then(result => {
      if (active) setEpisodes(result.data.find(item => item.movieId === movieId)?.episodes ?? []);
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load episodes"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [movieId]);
  return { episodes, loading, error };
}