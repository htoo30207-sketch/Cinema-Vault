import { GENRES } from "../../utils/constants";
export default function FilterChips({ value, onChange }: { value:string; onChange:(value:string)=>void }) {
  return <div className="cv-chips" aria-label="Filter by genre">{["All",...GENRES].map(genre=><button key={genre} onClick={()=>onChange(genre)} className={value===genre?"active":""}>{genre}</button>)}</div>;
}