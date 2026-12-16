import type { RecapEpisode } from "../../types/recap";
import { Play, Clock3 } from "lucide-react";
export default function EpisodeList({ episodes, selectedId, onSelect }: { episodes: RecapEpisode[]; selectedId?: string; onSelect: (episode: RecapEpisode)=>void }) {
  if (!episodes.length) return <p className="cv-muted">No episodes have been added yet.</p>;
  return <div className="cv-episode-list">{episodes.map(episode=><button key={episode.id} onClick={()=>onSelect(episode)} className={`cv-episode ${selectedId===episode.id?"selected":""}`}><span className="cv-episode-play"><Play size={16} fill="currentColor"/></span><span className="cv-episode-title"><strong>Episode {episode.episodeNumber}: {episode.title}</strong><small>{episode.language || "Recap"} · {episode.duration || "Video"}</small></span><Clock3 size={16}/></button>)}</div>;
}