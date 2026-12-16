export default function ErrorMessage({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="cv-error" role="alert"><strong>Something went wrong</strong><p>{message}</p>{onRetry && <button onClick={onRetry}>Try again</button>}</div>;
}