import { NavLink } from "react-router-dom";
import { Search, CircleUserRound, Clapperboard } from "lucide-react";

const links = [
  { to: "/", label: "Recap Tools", Icon: Clapperboard },
  { to: "/search", label: "Library", Icon: Search },
  { to: "/profile", label: "My Vault", Icon: CircleUserRound },
];

export default function BottomNav() {
  return (
    <nav className="cv-bottom-nav" aria-label="Main navigation">
      {links.map(({ to, label, Icon }) => (
        <NavLink key={label} to={to} end className={({ isActive }) => `cv-nav-link ${isActive ? "active" : ""}`}>
          <Icon size={20} />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
