import type { Movie } from "../../types/movie";
import MovieCard from "./MovieCard";
export default function MovieGrid({ movies }: { movies: Movie[] }) {
  if (!movies.length) return <div className="cv-empty">No recaps found. Try another search.</div>;
  return <div className="cv-movie-grid">{movies.map(movie=><MovieCard key={movie.id} movie={movie}/>)}</div>;
}