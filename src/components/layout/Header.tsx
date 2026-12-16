import { Link } from "react-router-dom";
import { Search, Clapperboard } from "lucide-react";
export default function Header() {
  return <header className="cv-header"><Link to="/" className="cv-brand"><span className="cv-brand-icon"><Clapperboard size={21}/></span><span>CINEMA<span className="cv-accent">VAULT</span></span></Link><Link aria-label="Search recaps" to="/search" className="cv-icon-button"><Search size={21}/></Link></header>;
}