import { Link } from "react-router-dom";
import { Play, Sparkles } from "lucide-react";
import type { Movie } from "../../types/movie";
export default function MovieHero({ movie }: { movie: Movie }) {
  return <section className="cv-hero" style={{backgroundImage:`linear-gradient(90deg,rgba(7,8,13,.96),rgba(7,8,13,.64) 55%,rgba(7,8,13,.12)),url(${movie.backdropUrl || movie.posterUrl})`}}><div className="cv-hero-content"><span className="cv-kicker"><Sparkles size={14}/> FEATURED RECAP</span><h1>{movie.title}</h1><p>{movie.releaseYear} · {movie.genres.join(" / ")}</p><p className="cv-hero-description">{movie.synopsis}</p><Link className="cv-primary-link" to={`/movie/${movie.slug}`}><Play size={17} fill="currentColor"/> Explore recap</Link></div></section>;
}