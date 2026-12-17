import { NavLink } from "react-router-dom";
import { House, Search, CircleUserRound, Clapperboard } from "lucide-react";
const links = [{to:"/",label:"Home",Icon:House},{to:"/search",label:"Explore",Icon:Search},{to:"/studio",label:"Recap Tools",Icon:Clapperboard},{to:"/profile",label:"My Vault",Icon:CircleUserRound}];
export default function BottomNav() {
  return <nav className="cv-bottom-nav" aria-label="Main navigation">{links.map(({to,label,Icon},index)=><NavLink key={label} to={to} end={index===0} className={({isActive})=>`cv-nav-link ${isActive?"active":""}`}><Icon size={20}/><span>{label}</span></NavLink>)}</nav>;
}