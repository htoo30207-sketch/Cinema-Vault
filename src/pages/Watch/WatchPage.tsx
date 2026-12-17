import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowRightCircle } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import { useMovieDetail } from "../../hooks/useMovieDetail";
import { useAppContext } from "../../context/AppContext";
import RecapPlayer from "../../components/movie/RecapPlayer";
import EpisodeList from "../../components/movie/EpisodeList";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";
import type { RecapEpisode } from "../../types/recap";

export default function WatchPage() {
  const { slug } = useParams();
  const { movies, loading, error } = useMovies();
  const movie = movies.find(item => item.slug === slug);
  const { episodes, loading: episodesLoading, error: episodesError } = useMovieDetail(movie?.id);
  const [selected, setSelected] = useState<RecapEpisode>();
  const { addRecent, watchProgress, saveWatchProgress } = useAppContext();

  useEffect(() => {
    setSelected(undefined);
    if (movie?.id) addRecent(movie.id);
  }, [movie?.id, addRecent]);

  if (loading) return <Loader label="Preparing recap..." />;
  if (error) return <ErrorMessage message={error} />;
  if (!movie) return <div className="cv-page">Movie not found. <Link to="/">Home</Link></div>;
  if (episodesLoading) return <Loader label="Loading recap episodes..." />;

  const active = selected && episodes.some(item => item.id === selected.id) ? selected : episodes[0];
  const activeIndex = active ? episodes.findIndex(item => item.id === active.id) : -1;
  const nextEpisode = activeIndex >= 0 ? episodes[activeIndex + 1] : undefined;
  return (
    <div className="cv-page">
      <Link className="cv-back" to={`/movie/${movie.slug}`}>← {movie.title}</Link>
      <div className="cv-page-heading">
        <span className="cv-kicker">NOW PLAYING</span>
        <h1>Watch Recap</h1>
        <p className="cv-muted">{movie.title}</p>
      </div>
      {episodesError ? <ErrorMessage message={episodesError} /> : (
        <>
          <RecapPlayer episode={active} progressSeconds={active ? watchProgress[active.id] || 0 : 0} onProgress={seconds => active && saveWatchProgress(active.id, seconds)} />
          {nextEpisode && <button className="cv-next-episode" onClick={() => setSelected(nextEpisode)}><span><small>UP NEXT</small><strong>Episode {nextEpisode.episodeNumber}: {nextEpisode.title}</strong></span><ArrowRightCircle size={21}/></button>}
          <section className="cv-section">
            <div className="cv-section-heading"><h2>Episodes</h2><span className="cv-muted">{episodes.length} available</span></div>
            <EpisodeList episodes={episodes} selectedId={active?.id} onSelect={setSelected} />
          </section>
        </>
      )}
    </div>
  );
}
