import { SlidersHorizontal, X } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import { useSearch } from "../../hooks/useSearch";
import SearchBar from "../../components/search/SearchBar";
import FilterChips from "../../components/search/FilterChips";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";

export default function SearchPage() {
  const { movies, loading, error } = useMovies();
  const search = useSearch(movies);
  const hasFilters = Boolean(search.query || search.genre !== "All" || search.status !== "All" || search.sort !== "popular");

  if (loading) return <Loader label="Loading library..." />;
  if (error) return <ErrorMessage message={error} />;

  return (
    <div className="cv-page">
      <div className="cv-page-heading">
        <span className="cv-kicker">DISCOVER YOUR NEXT STORY</span>
        <h1>Explore Recaps</h1>
        <p className="cv-muted">Search by title, original title, story, genre or release year.</p>
      </div>
      <SearchBar value={search.query} onChange={search.setQuery} />
      <FilterChips value={search.genre} onChange={search.setGenre} />
      <div className="cv-search-options">
        <label>
          <span><SlidersHorizontal size={14}/> Status</span>
          <select value={search.status} onChange={event => search.setStatus(event.target.value)} aria-label="Filter by status">
            <option value="All">All statuses</option>
            <option value="ongoing">Ongoing</option>
            <option value="completed">Completed</option>
          </select>
        </label>
        <label>
          <span>Sort by</span>
          <select value={search.sort} onChange={event => search.setSort(event.target.value as "popular" | "rating" | "newest" | "title")} aria-label="Sort results">
            <option value="popular">Featured / Popular</option>
            <option value="rating">Highest rated</option>
            <option value="newest">Newest first</option>
            <option value="title">Title A–Z</option>
          </select>
        </label>
      </div>
      <div className="cv-search-summary">
        <p className="cv-result-count">{search.results.length} {search.results.length === 1 ? "recap" : "recaps"} found</p>
        {hasFilters && <button type="button" onClick={search.clearFilters}><X size={13}/> Clear filters</button>}
      </div>
      <MovieGrid movies={search.results} />
    </div>
  );
}
