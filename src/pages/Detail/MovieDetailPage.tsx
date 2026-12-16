import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Bookmark, Star } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import { useMovieDetail } from "../../hooks/useMovieDetail";
import { useAppContext } from "../../context/AppContext";
import RecapPlayer from "../../components/movie/RecapPlayer";
import EpisodeList from "../../components/movie/EpisodeList";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";
import type { RecapEpisode } from "../../types/recap";
export default function MovieDetailPage() {
 const {slug}=useParams(); const {movies,loading,error}=useMovies();
 const movie=useMemo(()=>movies.find(item=>item.slug===slug),[movies,slug]);
 const {episodes,loading:episodesLoading,error:episodesError}=useMovieDetail(movie?.id);
 const [selected,setSelected]=useState<RecapEpisode>();
 const {favorites,toggleFavorite}=useAppContext();
 if(loading)return <Loader/>; if(error)return <ErrorMessage message={error}/>; if(!movie)return <div className="cv-page"><p>Movie not found.</p><Link to="/">Back home</Link></div>;
 const active=selected || episodes[0];
 return <div className="cv-page"><Link className="cv-back" to="/"><ArrowLeft size={17}/> Back to home</Link><section className="cv-detail"><img className="cv-detail-poster" src={movie.posterUrl} alt={movie.title}/><div className="cv-detail-info"><span className="cv-kicker">MOVIE RECAP</span><h1>{movie.title}</h1><p>{movie.releaseYear} · {movie.genres.join(" · ")}</p>{movie.rating!=null&&<span className="cv-gold"><Star size={15} fill="currentColor"/>{movie.rating.toFixed(1)}</span>}<p>{movie.synopsis}</p><button className="cv-outline-button" onClick={()=>toggleFavorite(movie.id)}><Bookmark size={16} fill={favorites.includes(movie.id)?"currentColor":"none"}/>{favorites.includes(movie.id)?"Saved":"Save to favorites"}</button></div></section><section className="cv-section"><h2>Watch Recap</h2>{episodesLoading?<Loader label="Loading episodes..."/>:episodesError?<ErrorMessage message={episodesError}/>:<><RecapPlayer episode={active}/><EpisodeList episodes={episodes} selectedId={active?.id} onSelect={setSelected}/></>}</section></div>;
}