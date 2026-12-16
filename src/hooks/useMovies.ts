import { useEffect, useState } from "react";
import type { Movie } from "../types/movie";
import { getMovies } from "../services/api/githubApi";
export function useMovies() {
  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getMovies().then(result => { if (active) setMovies(result.data); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load movies"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return { movies, loading, error };
}