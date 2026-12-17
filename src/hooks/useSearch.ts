import { useMemo, useState } from "react";
import type { Movie } from "../types/movie";

type SortMode = "popular" | "rating" | "newest" | "title";

export function useSearch(movies: Movie[]) {
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("All");
  const [status, setStatus] = useState("All");
  const [sort, setSort] = useState<SortMode>("popular");

  const results = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const filtered = movies.filter(movie => {
      const searchable = [
        movie.title,
        movie.originalTitle || "",
        movie.synopsis,
        movie.genres.join(" "),
        String(movie.releaseYear)
      ].join(" ").toLocaleLowerCase();
      const matchesText = !term || searchable.includes(term);
      const matchesGenre = genre === "All" || movie.genres.some(item => item.toLocaleLowerCase() === genre.toLocaleLowerCase());
      const matchesStatus = status === "All" || movie.status === status;
      return matchesText && matchesGenre && matchesStatus;
    });

    return filtered.sort((a, b) => {
      if (sort === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
      if (sort === "newest") return b.releaseYear - a.releaseYear;
      if (sort === "title") return a.title.localeCompare(b.title);
      return Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (b.rating ?? 0) - (a.rating ?? 0);
    });
  }, [movies, query, genre, status, sort]);

  const clearFilters = () => {
    setQuery("");
    setGenre("All");
    setStatus("All");
    setSort("popular");
  };

  return { query, setQuery, genre, setGenre, status, setStatus, sort, setSort, results, clearFilters };
}
