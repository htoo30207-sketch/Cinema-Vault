import type { RecapEpisode } from "../../types/recap";
import { Play, Clock3, Link2Off, CircleCheck } from "lucide-react";

export default function EpisodeList({ episodes, selectedId, onSelect }: { episodes: RecapEpisode[]; selectedId?: string; onSelect: (episode: RecapEpisode) => void }) {
  if (!episodes.length) return <p className="cv-muted">No episodes have been added yet.</p>;

  return (
    <div className="cv-episode-list" aria-label="Recap episodes">
      {episodes.map(episode => {
        const hasVideo = Boolean(episode.videoUrl?.trim());
        return (
          <button
            key={episode.id}
            type="button"
            aria-pressed={selectedId === episode.id}
            onClick={() => onSelect(episode)}
            className={`cv-episode ${selectedId === episode.id ? "selected" : ""} ${hasVideo ? "" : "cv-episode-unavailable"}`}
          >
            <span className="cv-episode-play"><Play size={16} fill="currentColor"/></span>
            <span className="cv-episode-title">
              <strong>Episode {episode.episodeNumber}: {episode.title}</strong>
              <small>{episode.language || "Recap"} · {episode.duration || "Duration unavailable"}</small>
              <small className={hasVideo ? "cv-episode-status cv-episode-status-ready" : "cv-episode-status"}>
                {hasVideo ? <><CircleCheck size={12}/> Video link added</> : <><Link2Off size={12}/> Video link not added yet</>}
              </small>
            </span>
            <Clock3 size={16}/>
          </button>
        );
      })}
    </div>
  );
}
