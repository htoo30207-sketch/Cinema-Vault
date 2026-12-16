export interface RecapEpisode {
  id: string;
  movieId: string;
  title: string;
  episodeNumber: number;
  duration?: string;
  language?: string;
  videoUrl: string;
  thumbnailUrl?: string;
  publishedAt?: string;
}
export interface RecapCollection {
  movieId: string;
  episodes: RecapEpisode[];
}