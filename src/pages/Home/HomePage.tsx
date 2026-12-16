import { Link } from "react-router-dom";
import { ArrowRight, Flame } from "lucide-react";
import { useMovies } from "../../hooks/useMovies";
import MovieHero from "../../components/movie/MovieHero";
import MovieGrid from "../../components/movie/MovieGrid";
import Loader from "../../components/common/Loader";
import ErrorMessage from "../../components/common/ErrorMessage";
export default function HomePage() {
  const {movies,loading,error}=useMovies();
  if(loading)return <Loader label="Loading movie recaps..."/>;
  if(error)return <ErrorMessage message={error}/>;
  const featured=movies.find(movie=>movie.featured) || movies[0];
  return <div className="cv-page">{featured && <MovieHero movie={featured}/>}<section className="cv-section"><div className="cv-section-heading"><div><span className="cv-kicker"><Flame size={14}/> FRESH STORIES</span><h2>Popular Recaps</h2></div><Link to="/search">View all <ArrowRight size={15}/></Link></div><MovieGrid movies={movies}/></section></div>;
}