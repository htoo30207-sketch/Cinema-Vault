import { useMovies } from "../../hooks/useMovies";
import { useSearch } from "../../hooks/useSearch";
import SearchBar from "../../components/search/SearchBar";
import FilterChips from "../../components/search/FilterChips";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";
export default function SearchPage() {
 const {movies,loading,error}=useMovies(); const search=useSearch(movies);
 if(loading)return <Loader label="Loading library..."/>; if(error)return <ErrorMessage message={error}/>;
 return <div className="cv-page"><div className="cv-page-heading"><span className="cv-kicker">DISCOVER YOUR NEXT STORY</span><h1>Explore Recaps</h1></div><SearchBar value={search.query} onChange={search.setQuery}/><FilterChips value={search.genre} onChange={search.setGenre}/><p className="cv-result-count">{search.results.length} results</p><MovieGrid movies={search.results}/></div>;
}