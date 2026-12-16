import { Link } from "react-router-dom";
import { Bookmark, Film } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import { useAppContext } from "../../context/AppContext";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";
export default function ProfilePage() {
 const {movies,loading}=useMovies(); const {favorites}=useAppContext();
 if(loading)return <Loader/>;
 const saved=movies.filter(movie=>favorites.includes(movie.id));
 return <div className="cv-page"><div className="cv-page-heading"><span className="cv-kicker">YOUR COLLECTION</span><h1>My Vault</h1></div><div className="cv-profile-stats"><div><Bookmark/><strong>{saved.length}</strong><span>Saved titles</span></div><div><Film/><strong>{movies.length}</strong><span>In library</span></div></div><h2>Favorites</h2>{saved.length?<MovieGrid movies={saved}/>:<div className="cv-empty">Your saved recaps will appear here. <Link to="/search">Explore movies</Link></div>}</div>;
}