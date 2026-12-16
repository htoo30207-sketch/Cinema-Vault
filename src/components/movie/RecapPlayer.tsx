import { PlayCircle, ExternalLink } from "lucide-react";
import type { RecapEpisode } from "../../types/recap";
export default function RecapPlayer({ episode }: { episode?: RecapEpisode }) {
  if (!episode) return <div className="cv-player cv-player-empty">Choose an episode to watch.</div>;
  if (!episode.videoUrl) return <div className="cv-player cv-player-empty"><PlayCircle size={42}/><strong>Recap video link not added yet</strong><span>Add a public videoUrl in data/recaps.json or your GitHub data repository.</span></div>;
  return <div className="cv-player"><video controls playsInline preload="metadata" poster={episode.thumbnailUrl}><source src={episode.videoUrl}/></video><a href={episode.videoUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a></div>;
}