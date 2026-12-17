import { useEffect, useRef, useState } from "react";
import { PlayCircle, ExternalLink, RefreshCw, AlertTriangle } from "lucide-react";
import type { SyntheticEvent } from "react";
import type { RecapEpisode } from "../../types/recap";
import { resolveVideoSource } from "../../utils/videoSource";

interface Props {
  episode?: RecapEpisode;
  progressSeconds?: number;
  onProgress?: (seconds: number) => void;
}

export default function RecapPlayer({ episode, progressSeconds = 0, onProgress }: Props) {
  const lastSavedBucket = useRef(-1);
  const [playbackError, setPlaybackError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const source = episode?.videoUrl ? resolveVideoSource(episode.videoUrl) : null;

  useEffect(() => {
    lastSavedBucket.current = -1;
    setPlaybackError(false);
    setRetryKey(0);
  }, [episode?.id]);

  const handleVideoError = (_event: SyntheticEvent<HTMLVideoElement>) => setPlaybackError(true);
  const retryPlayback = () => {
    setPlaybackError(false);
    setRetryKey(value => value + 1);
  };

  if (!episode) return <div className="cv-player cv-player-empty">Choose an episode to watch.</div>;
  if (!episode.videoUrl || !source) {
    return <div className="cv-player cv-player-empty">
      <PlayCircle size={42}/>
      <strong>Recap video link not added yet</strong>
      <span>Add a direct MP4/WebM/MOV link, a YouTube video link, or a Bilibili video link.</span>
    </div>;
  }

  if (source.kind === "embed") {
    return <div className="cv-player">
      <div className="cv-embed-player">
        <iframe
          key={episode.id}
          src={source.url}
          title={episode.title + " — " + source.provider}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
      <p className="cv-resume-note">{source.provider} player · playback position saving is available for direct video files.</p>
      <a href={episode.videoUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a>
    </div>;
  }

  if (source.kind === "unsupported") {
    return <div className="cv-player cv-player-empty">
      <PlayCircle size={42}/>
      <strong>This video link is not directly playable</strong>
      <span>Use a direct MP4/WebM/MOV link or a supported YouTube/Bilibili video page link.</span>
      <a href={source.url} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a>
    </div>;
  }

  if (playbackError) {
    return <div className="cv-player cv-player-empty cv-player-error">
      <AlertTriangle size={38}/>
      <strong>Video could not be played</strong>
      <span>The source may be unavailable, blocked, or not a supported video format. Your saved watch position has been kept.</span>
      <button type="button" className="cv-button cv-button--secondary" onClick={retryPlayback}><RefreshCw size={14}/> Try again</button>
      <a href={source.url} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a>
    </div>;
  }

  return <div className="cv-player">
    <video
      key={episode.id + "-" + retryKey}
      controls
      playsInline
      preload="metadata"
      poster={episode.thumbnailUrl}
      onError={handleVideoError}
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
      <source src={source.url}/>
      Your browser cannot play this video format.
    </video>
    {progressSeconds > 5 && <p className="cv-resume-note">Resume position saved · {Math.floor(progressSeconds / 60)}:{String(Math.floor(progressSeconds % 60)).padStart(2, "0")}</p>}
    <a href={source.url} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Open video source</a>
  </div>;
}
