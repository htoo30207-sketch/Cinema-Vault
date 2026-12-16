import { Search, X } from "lucide-react";
export default function SearchBar({ value, onChange }: { value: string; onChange: (value:string)=>void }) {
  return <label className="cv-search"><Search size={19}/><input value={value} onChange={event=>onChange(event.target.value)} placeholder="Search movies, stories, genres..." aria-label="Search movies"/>{value && <button type="button" onClick={()=>onChange("")} aria-label="Clear search"><X size={17}/></button>}</label>;
}