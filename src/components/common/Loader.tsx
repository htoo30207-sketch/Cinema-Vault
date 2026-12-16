export default function Loader({ label = "Loading..." }: { label?: string }) {
  return <div className="cv-loader" role="status"><span className="cv-spinner" />{label}</div>;
}