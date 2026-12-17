import { Link } from "react-router-dom";
import type { Movie } from "../../types/movie";
import { Bookmark, Film, History, PlayCircle } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import { useAppContext } from "../../context/AppContext";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";

export default function ProfilePage() {
  const { movies, loading } = useMovies();
  const { favorites, recent, watchProgress } = useAppContext();
  if (loading) return <Loader />;

  const saved = movies.filter(movie => favorites.includes(movie.id));
  const recentlyWatched = recent.map(id => movies.find(movie => movie.id === id)).filter((movie): movie is Movie => Boolean(movie));
  const inProgressCount = Object.values(watchProgress).filter(seconds => seconds > 0).length;

  return (
    <div className="cv-page">
      <div className="cv-page-heading"><span className="cv-kicker">YOUR COLLECTION</span><h1>My Vault</h1></div>
      <div className="cv-profile-stats">
        <div><Bookmark/><strong>{saved.length}</strong><span>Saved titles</span></div>
        <div><Film/><strong>{movies.length}</strong><span>In library</span></div>
        <div><PlayCircle/><strong>{inProgressCount}</strong><span>In progress</span></div>
      </div>
      <section className="cv-section">
        <div className="cv-section-heading"><div><span className="cv-kicker"><History size={13}/> PICK UP WHERE YOU LEFT OFF</span><h2>Recently Watched</h2></div></div>
        {recentlyWatched.length ? <MovieGrid movies={recentlyWatched} /> : <div className="cv-empty">Movies you open to watch will appear here.</div>}
      </section>
      <section className="cv-section">
        <h2>Favorites</h2>
        {saved.length ? <MovieGrid movies={saved} /> : <div className="cv-empty">Your saved recaps will appear here. <Link to="/search">Explore movies</Link></div>}
      </section>
    </div>
  );
}
