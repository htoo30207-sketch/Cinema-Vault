import { Link } from "react-router-dom";
import { Star, Play } from "lucide-react";
import type { Movie } from "../../types/movie";
export default function MovieCard({ movie }: { movie: Movie }) {
  return <Link to={`/movie/${movie.slug}`} className="cv-movie-card"><div className="cv-poster"><img src={movie.posterUrl} alt={movie.title} loading="lazy"/><span className="cv-poster-play"><Play fill="currentColor" size={20}/></span>{movie.rating != null && <span className="cv-rating"><Star size={12} fill="currentColor"/>{movie.rating.toFixed(1)}</span>}</div><div className="cv-card-copy"><h3>{movie.title}</h3><p>{movie.releaseYear} · {movie.genres.slice(0,2).join(", ")}</p></div></Link>;
}