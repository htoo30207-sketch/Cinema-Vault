import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Clapperboard, FileText, Film, Download, Link2, Upload, Scissors, Copy, Check } from "lucide-react";

type ExportFormat = "txt" | "srt";
const STORAGE_KEY = "cinema-vault-studio-draft-v1";

function saveTextFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function toSrt(lines: string) {
  return lines.split("\n").map(line => line.trim()).filter(Boolean).map((line, index) => {
    const start = index * 5;
    const end = start + 5;
    const stamp = (seconds: number) => {
      const h = Math.floor(seconds / 3600).toString().padStart(2, "0");
      const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, "0");
      const s = (seconds % 60).toString().padStart(2, "0");
      return `${h}:${m}:${s},000`;
    };
    return `${index + 1}\n${stamp(start)} --> ${stamp(end)}\n${line}`;
  }).join("\n\n");
}

export default function StudioPage() {
  const [project, setProject] = useState("My Recap Project");
  const [sourceUrl, setSourceUrl] = useState("");
  const [script, setScript] = useState("");
  const [splitMinutes, setSplitMinutes] = useState("3");
  const [videoName, setVideoName] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const draft = JSON.parse(saved) as { project?: string; sourceUrl?: string; script?: string; splitMinutes?: string };
        setProject(draft.project || "My Recap Project");
        setSourceUrl(draft.sourceUrl || "");
        setScript(draft.script || "");
        setSplitMinutes(draft.splitMinutes || "3");
      }
    } catch { /* Ignore an invalid local draft. */ }
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ project, sourceUrl, script, splitMinutes }));
  }, [project, sourceUrl, script, splitMinutes]);

  const lines = useMemo(() => script.split("\n").map(line => line.trim()).filter(Boolean), [script]);
  const chunks = useMemo(() => {
    const perChunk = Math.max(1, Number(splitMinutes) * 12);
    const result: string[][] = [];
    for (let i = 0; i < lines.length; i += perChunk) result.push(lines.slice(i, i + perChunk));
    return result;
  }, [lines, splitMinutes]);

  function handleFile(file?: File) {
    if (!file) return;
    setVideoName(file.name);
  }

  async function copyScript() {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  }

  return <div className="cv-page cv-studio">
    <div className="cv-page-heading">
      <span className="cv-kicker"><Clapperboard size={14}/> MOVIE RECAP WORKSPACE</span>
      <h1>Recap Studio</h1>
      <p className="cv-muted">Import your source, prepare the narration script, and export working files.</p>
    </div>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>01</span><div><h2>Start a project</h2><p>Project details and source video</p></div></div>
      <label className="cv-field-label" htmlFor="cv-project-name">Project name</label>
      <input id="cv-project-name" className="cv-field" value={project} onChange={e => setProject(e.target.value)} placeholder="Enter project name"/>
      <label className="cv-field-label" htmlFor="cv-source-url">Video source URL</label>
      <div className="cv-field-with-icon"><Link2 size={17}/><input id="cv-source-url" value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} placeholder="Paste a YouTube, Bilibili or direct video link"/></div>
      <label className="cv-upload-zone">
        <Upload size={22}/><strong>{videoName || "Choose a video file"}</strong><span>Local file selection · MP4, MOV, WebM</span>
        <input type="file" accept="video/mp4,video/quicktime,video/webm,video/*" onChange={e => handleFile(e.target.files?.[0])}/>
      </label>
      <p className="cv-tool-note">Source links are saved in this browser. Automatic downloading and video extraction are not connected yet; a selected file is not uploaded to a server.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>02</span><div><h2>Prepare your script</h2><p>Paste or write narration, one subtitle line per row</p></div></div>
      <textarea className="cv-script-editor" value={script} onChange={e => setScript(e.target.value)} placeholder="ဒီနေရာမှာ Movie Recap ဇာတ်ကြောင်းကို ရေးပါ သို့မဟုတ် ကူးထည့်ပါ..."/>
      <div className="cv-studio-meta"><span>{lines.length} script lines</span><button className="cv-outline-button" onClick={copyScript}><Copy size={14}/>{copied ? "Copied" : "Copy script"}</button></div>
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={() => saveTextFile("recap-script.txt", script, "text/plain;charset=utf-8")} disabled={!script.trim()}><FileText size={15}/> Export TXT</button>
        <button className="cv-button cv-button--primary" onClick={() => saveTextFile("recap-subtitles.srt", toSrt(script), "text/plain;charset=utf-8")} disabled={!script.trim()}><Download size={15}/> Export SRT</button>
      </div>
      <p className="cv-tool-note">SRT export assigns a temporary 5-second duration to each line. Adjust subtitle timing in a video editor before publishing.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>03</span><div><h2>Split planning</h2><p>Organize script lines into recap-sized chunks</p></div></div>
      <label className="cv-field-label" htmlFor="cv-split">Target chunk length</label>
      <select id="cv-split" className="cv-field" value={splitMinutes} onChange={e => setSplitMinutes(e.target.value)}>
        <option value="1">1 minute</option><option value="3">3 minutes</option><option value="5">5 minutes</option><option value="10">10 minutes</option>
      </select>
      <div className="cv-chunk-summary"><Scissors size={17}/><strong>{chunks.length}</strong><span>script chunks · approximately {splitMinutes} minute target each</span></div>
      {chunks.length > 0 && <div className="cv-chunk-list">{chunks.map((chunk, index) => <div className="cv-chunk-row" key={index}><span>CHUNK {index + 1}</span><strong>{chunk.length} lines</strong><small>{chunk[0].slice(0, 72)}</small></div>)}</div>}
      <p className="cv-tool-note">Chunk planning groups 12 narration lines per minute. It does not physically cut the video file.</p>
    </section>

    <section className="cv-studio-next">
      <Film size={22}/><div><strong>Next production modules</strong><p>AI source transcription, Burmese translation, Thiha TTS, timeline editing, and FFmpeg video rendering need backend processing services before they can run.</p></div>
    </section>
    <Link className="cv-back" to="/">← Back to Cinema Vault</Link>
  </div>;
}
