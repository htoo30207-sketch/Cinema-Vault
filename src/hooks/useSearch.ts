import { useMemo, useState } from "react";
import type { Movie } from "../types/movie";
export function useSearch(movies: Movie[]) {
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("All");
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    return movies.filter(movie => {
      const matchesText = !term || movie.title.toLowerCase().includes(term) || movie.synopsis.toLowerCase().includes(term);
      const matchesGenre = genre === "All" || movie.genres.includes(genre);
      return matchesText && matchesGenre;
    });
  }, [movies, query, genre]);
  return { query, setQuery, genre, setGenre, results };
}