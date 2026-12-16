import { useParams, Link } from "react-router-dom";
import { useMovies } from "../../hooks/useMovies";
import { useMovieDetail } from "../../hooks/useMovieDetail";
import RecapPlayer from "../../components/movie/RecapPlayer";
import Loader from "../../components/common/Loader";
export default function WatchPage() {
 const {slug}=useParams(); const {movies,loading}=useMovies(); const movie=movies.find(item=>item.slug===slug);
 const {episodes,loading:episodesLoading}=useMovieDetail(movie?.id);
 if(loading||episodesLoading)return <Loader label="Preparing recap..."/>;
 if(!movie)return <div className="cv-page">Movie not found. <Link to="/">Home</Link></div>;
 return <div className="cv-page"><Link className="cv-back" to={`/movie/${movie.slug}`}>← {movie.title}</Link><h1>Watch Recap</h1><RecapPlayer episode={episodes[0]}/></div>;
}