export interface Movie {
  id: string;
  slug: string;
  title: string;
  originalTitle?: string;
  synopsis: string;
  posterUrl: string;
  backdropUrl?: string;
  releaseYear: number;
  genres: string[];
  rating?: number;
  status?: "ongoing" | "completed";
  featured?: boolean;
  recapIds: string[];
}