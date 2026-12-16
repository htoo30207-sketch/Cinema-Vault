export interface ApiResult<T> {
  data: T;
  source: "github" | "local";
}
export interface ApiError {
  message: string;
  status?: number;
}