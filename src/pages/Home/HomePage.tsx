import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Flame, Clock3, TrendingUp } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import MovieHero from "../../components/movie/MovieHero";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";

export default function HomePage() {
  const { movies, loading, error } = useMovies();
  const trending = useMemo(() => [...movies].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 8), [movies]);
  const latest = useMemo(() => [...movies].sort((a, b) => b.releaseYear - a.releaseYear), [movies]);
  const featured = movies.find(movie => movie.featured) || trending[0] || movies[0];
  if (loading) return <Loader label="Loading movie recaps..." />;
  if (error) return <ErrorMessage message={error} />;
  return (
    <div className="cv-page">
      {featured && <MovieHero movie={featured} />}
      <section className="cv-section">
        <div className="cv-section-heading">
          <div><span className="cv-kicker"><TrendingUp size={14}/> TOP RATED</span><h2>Trending Recaps</h2></div>
          <Link to="/search">View all <ArrowRight size={15}/></Link>
        </div>
        {trending.length ? <MovieGrid movies={trending}/> : <div className="cv-empty">No recaps available yet.</div>}
      </section>
      <section className="cv-section">
        <div className="cv-section-heading">
          <div><span className="cv-kicker"><Clock3 size={14}/> RECENTLY ADDED</span><h2>Latest Recaps</h2></div>
          <Link to="/search">Browse library <ArrowRight size={15}/></Link>
        </div>
        {latest.length ? <MovieGrid movies={latest}/> : <div className="cv-empty">New recaps will appear here.</div>}
      </section>
    </div>
  );
}
