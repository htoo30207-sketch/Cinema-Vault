import { useEffect, useRef } from "react";
import { PlayCircle, ExternalLink } from "lucide-react";
import type { RecapEpisode } from "../../types/recap";

interface Props {
  episode?: RecapEpisode;
  progressSeconds?: number;
  onProgress?: (seconds: number) => void;
}

export default function RecapPlayer({ episode, progressSeconds = 0, onProgress }: Props) {
  const lastSavedBucket = useRef(-1);

  useEffect(() => {
    lastSavedBucket.current = -1;
  }, [episode?.id]);

  if (!episode) return <div className="cv-player cv-player-empty">Choose an episode to watch.</div>;
  if (!episode.videoUrl) {
    return <div className="cv-player cv-player-empty">
      <PlayCircle size={42}/>
      <strong>Recap video link not added yet</strong>
      <span>Add a public videoUrl in data/recaps.json or your GitHub data repository.</span>
    </div>;
  }

  return <div className="cv-player">
    <video
      key={episode.id}
      controls
      playsInline
      preload="metadata"
      poster={episode.thumbnailUrl}
      onLoadedMetadata={event => {
        const video = event.currentTarget;
        if (progressSeconds > 5 && Number.isFinite(video.duration) && progressSeconds < video.duration - 5) {
          video.currentTime = progressSeconds;
        }
      }}
      onTimeUpdate={event => {
        const seconds = event.currentTarget.currentTime;
        const bucket = Math.floor(seconds / 5);
        if (bucket !== lastSavedBucket.current) {
          lastSavedBucket.current = bucket;
          onProgress?.(seconds);
        }
      }}
      onEnded={() => {
        lastSavedBucket.current = -1;
        onProgress?.(0);
      }}
    >
      <source src={episode.videoUrl}/>
    </video>
    {progressSeconds > 5 && <p className="cv-resume-note">Resume position saved · {Math.floor(progressSeconds / 60)}:{String(Math.floor(progressSeconds % 60)).padStart(2, "0")}</p>}
    <a href={episode.videoUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a>
  </div>;
}
