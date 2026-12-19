import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Clapperboard, Download, Film, Plus, Subtitles, Scissors, Trash2, Upload } from "lucide-react";
import { parseSubtitleFile, type SubtitleCue } from "../../utils/subtitleParser";

type VideoRecord = { id: string; filename: string; duration: number; size: number; format: string };
type Segment = { id: string; start: number; end: number };
type JobClip = { filename: string; url: string; duration: number; size: number };
const MAX_UPLOAD = 50 * 1024 * 1024;
const formatTime = (value: number) => {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`;
};
const makeSegment = (start: number, end: number): Segment => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, start, end });
function buildNarrationCues(source: string): SubtitleCue[] {
  const normalized = source.replace(/\r/g, "").trim();
  if (!normalized) return [];
  const lines: string[] = [];
  const sourceLines = normalized.split(/\n+/u).map(value => value.trim()).filter(Boolean);
  for (const sourceLine of sourceLines) {
    const match = sourceLine.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    const prefix = match ? `${match[1].trim()}: ` : "";
    const body = match ? match[2].trim() : sourceLine;
    const sentences = body.split(/(?<=[။!?])\s*/u).map(value => value.trim()).filter(Boolean);
    for (const sentence of sentences) {
      if ((prefix + sentence).length <= 450) { lines.push(prefix + sentence); continue; }
      const chars = Array.from(sentence);
      while (chars.length > 450) lines.push(prefix + chars.splice(0, 450).join(""));
      if (chars.length) lines.push(prefix + chars.join(""));
    }
  }
  if (lines.length > 200) return [];
  return lines.map((text, index) => ({ id: index + 1, startMs: 0, endMs: 0, text }));
}

export default function TimelineEditorPage() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [video, setVideo] = useState<VideoRecord | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadMessage, setUploadMessage] = useState("");
  const [trimStart, setTrimStart] = useState("0");
  const [trimEnd, setTrimEnd] = useState("");
  const [segments, setSegments] = useState<Segment[]>([]);
  const [jobId, setJobId] = useState("");
  const [jobStatus, setJobStatus] = useState("");
  const [jobProgress, setJobProgress] = useState(0);
  const [jobMessage, setJobMessage] = useState("");
  const [exported, setExported] = useState<JobClip | null>(null);
  const [narrationText, setNarrationText] = useState("");
  const [speakerVoiceText, setSpeakerVoiceText] = useState("");
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleMessage, setSubtitleMessage] = useState("");
  const [subtitleEnabled, setSubtitleEnabled] = useState(true);
  const [subtitleSizeLevel, setSubtitleSizeLevel] = useState<"1L" | "2L">("1L");
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!file) { setPreviewUrl(""); setDuration(0); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!jobId || jobStatus === "completed" || jobStatus === "failed") return;
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${jobId}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check export status.");
        if (!active) return;
        const job = data.job;
        setJobStatus(job.status);
        setJobProgress(Number(job.progress || 0));
        if (job.status === "failed") setJobMessage(job.error || "Final recap export failed.");
        if (job.status === "completed") {
          const output = job.clips?.[0];
          if (output) setExported(output);
          setJobMessage("Final Movie Recap MP4 completed. Video, speaker-matched Thiha/Nilar narration, and Burmese subtitles are combined.");
        }
      } catch (error) {
        if (active) setJobMessage(error instanceof Error ? error.message : "Could not check export status.");
      }
    };
    const timer = window.setInterval(poll, 2000);
    poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [jobId, jobStatus]);

  const totalDuration = useMemo(() => segments.reduce((sum, segment) => sum + segment.end - segment.start, 0), [segments]);

  async function uploadSource() {
    if (!file) return;
    if (file.size > MAX_UPLOAD) { setUploadMessage("လက်ရှိ Free Storage Plan တွင် ဗီဒီယိုဖိုင် 50 MB ထက် မကျော်ရပါ။"); return; }
    setUploading(true); setUploadProgress(0); setUploadMessage(""); setVideo(null); setSegments([]);
    try {
      const form = new FormData(); form.append("video", file);
      const result = await new Promise<any>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", "/api/upload");
        request.upload.onprogress = event => { if (event.lengthComputable) setUploadProgress(Math.round(event.loaded / event.total * 100)); };
        request.onload = () => {
          let body: any = {};
          try { body = JSON.parse(request.responseText || "{}"); } catch { /* handled below */ }
          if (request.status >= 200 && request.status < 300) resolve(body);
          else reject(new Error(body.error || "Video upload failed."));
        };
        request.onerror = () => reject(new Error("Network error during upload."));
        request.send(form);
      });
      setVideo(result.video);
      setDuration(result.video.duration);
      setTrimStart("0"); setTrimEnd(String(result.video.duration));
      setSegments([makeSegment(0, result.video.duration)]);
      setUploadMessage("Upload အောင်မြင်ပါပြီ။ Timeline ထဲမှာ ဖြတ်တောက်မယ့်အပိုင်းတွေ သတ်မှတ်နိုင်ပါပြီ။");
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : "Video upload failed.");
    } finally { setUploading(false); }
  }

  function addSegment() {
    if (!video) return;
    const start = Number(trimStart);
    const end = Number(trimEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > duration || end <= start) {
      setUploadMessage("Start / End အချိန်ကို မှန်ကန်စွာ ထည့်ပါ။ End သည် Start ထက် ကြီးရပါမည်။");
      return;
    }
    setSegments(current => [...current, makeSegment(start, end)]);
    setUploadMessage("");
  }

  function updateSegment(id: string, field: "start" | "end", value: string) {
    const number = Number(value);
    setSegments(current => current.map(segment => segment.id === id ? { ...segment, [field]: Number.isFinite(number) ? number : 0 } : segment));
  }

  function moveSegment(index: number, direction: -1 | 1) {
    setSegments(current => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function exportTimeline() {
    if (!video || !segments.length) return;
    if (!narrationText.trim()) { setJobMessage("Thiha အသံထုတ်ရန် မြန်မာဇာတ်ကြောင်းစာသား ထည့်ပါ။"); return; }
    const exportCues = subtitleCues.length ? subtitleCues : buildNarrationCues(narrationText);
    const speakerVoiceMap: Record<string, string> = {};
    for (const line of speakerVoiceText.split(/\r?\n/u)) {
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const speaker = line.slice(0, separator).trim();
      const voiceName = line.slice(separator + 1).trim().toLowerCase();
      if (speaker && (voiceName === "thiha" || voiceName === "nilar")) {
        speakerVoiceMap[speaker] = voiceName === "thiha" ? "my-MM-ThihaNeural" : "my-MM-NilarNeural";
      }
    }
    if (!exportCues.length) { setJobMessage("ဇာတ်ကြောင်းကို စာကြောင်းခွဲမရပါ။ စာသားကို ပြန်စစ်ပါ (စာကြောင်း ၂၀၀ အထိ)။"); return; }
    const invalid = segments.some(segment => !Number.isFinite(segment.start) || !Number.isFinite(segment.end) || segment.start < 0 || segment.end > duration || segment.end <= segment.start);
    if (invalid) { setJobMessage("Timeline ထဲက Start / End အချိန်တွေကို ပြန်စစ်ပါ။"); return; }
    setExported(null); setJobMessage(""); setJobStatus("starting");
    try {
      const response = await fetch(`/api/videos/${video.id}/recap-export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: segments.map(({ start, end }) => ({ start, end })), narrationText: narrationText.trim(), subtitles: exportCues, speakerVoiceMap, subtitleEnabled, subtitleSizeLevel })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start timeline export.");
      setJobId(data.job.id); setJobStatus("processing"); setJobProgress(0);
      setJobMessage("FFmpeg က Speaker အလိုက် Thiha/Nilar အသံတွေ၊ Video နဲ့ မြန်မာစာတန်းကို Timing ကိုက်ညီအောင် ပေါင်းစပ်နေပါတယ်။");
    } catch (error) {
      setJobStatus("failed");
      setJobMessage(error instanceof Error ? error.message : "Timeline export failed.");
    }
  }

  return <div className="cv-page cv-studio cv-timeline-page">
    <div className="cv-page-heading">
      <span className="cv-kicker"><Film size={14}/> VIDEO PRODUCTION</span>
      <h1>Timeline Editor</h1>
      <p className="cv-muted">Upload a source video, select the exact moments you need, arrange the clips, then export one MP4.</p>
    </div>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>01</span><div><h2>Import source video</h2><p>Choose a video and upload it to the FFmpeg server</p></div></div>
      <label className="cv-upload-zone">
        <Upload size={22}/><strong>{file?.name || "Choose a video file"}</strong><span>MP4, MOV, M4V, WebM, MKV · maximum 50 MB</span>
        <input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/*" onChange={event => { setFile(event.target.files?.[0] || null); setVideo(null); setSegments([]); setExported(null); setSubtitleCues([]); setSubtitleMessage(""); setUploadMessage(""); }}/>
      </label>
      {previewUrl && <div className="cv-timeline-preview"><video ref={videoRef} src={previewUrl} controls playsInline preload="metadata" onLoadedMetadata={event => setDuration(event.currentTarget.duration)}/></div>}
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={uploadSource} disabled={!file || uploading}><Upload size={15}/>{uploading ? "Uploading..." : "Upload source video"}</button>
        {video && <span className="cv-timeline-source">{video.filename} · {formatTime(video.duration)}</span>}
      </div>
      {uploading && <div className="cv-transfer-progress"><div><span>Uploading source video</span><strong>{uploadProgress}%</strong></div><progress max="100" value={uploadProgress}/></div>}
      {uploadMessage && <p className="cv-import-message" role="status">{uploadMessage}</p>}
      <p className="cv-tool-note">Source videos, exported MP4 files, and processing-job status are saved in private Supabase Storage. If the server restarts during a render, the job is marked failed instead of disappearing.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>02</span><div><h2>Cut and add timeline clips</h2><p>Enter start and end times in seconds, then add each selected range</p></div></div>
      <div className="cv-timeline-range">
        <label><span>Start (seconds)</span><input className="cv-field" type="number" min="0" max={duration || undefined} step="0.1" value={trimStart} onChange={event => setTrimStart(event.target.value)} disabled={!video}/></label>
        <label><span>End (seconds)</span><input className="cv-field" type="number" min="0" max={duration || undefined} step="0.1" value={trimEnd} onChange={event => setTrimEnd(event.target.value)} disabled={!video}/></label>
        <button className="cv-button cv-button--primary" onClick={addSegment} disabled={!video}><Plus size={15}/> Add clip</button>
      </div>
      {video && <div className="cv-timeline-ruler"><span>00:00</span><div><i style={{ left: "0%", width: "100%" }}/></div><span>{formatTime(duration)}</span></div>}
      <div className="cv-timeline-list">
        {!segments.length && <div className="cv-empty">Add one or more clip ranges to build your timeline.</div>}
        {segments.map((segment, index) => <div className="cv-timeline-item" key={segment.id}>
          <div className="cv-timeline-item-head"><strong>CLIP {String(index + 1).padStart(2, "0")}</strong><span>{formatTime(Math.max(0, segment.end - segment.start))}</span></div>
          <div className="cv-timeline-item-fields">
            <label>In <input type="number" min="0" max={duration || undefined} step="0.1" value={segment.start} onChange={event => updateSegment(segment.id, "start", event.target.value)}/></label>
            <label>Out <input type="number" min="0" max={duration || undefined} step="0.1" value={segment.end} onChange={event => updateSegment(segment.id, "end", event.target.value)}/></label>
            <div className="cv-timeline-controls">
              <button aria-label="Move clip up" onClick={() => moveSegment(index, -1)} disabled={index === 0}><ArrowUp size={15}/></button>
              <button aria-label="Move clip down" onClick={() => moveSegment(index, 1)} disabled={index === segments.length - 1}><ArrowDown size={15}/></button>
              <button aria-label="Remove clip" onClick={() => setSegments(current => current.filter(item => item.id !== segment.id))}><Trash2 size={15}/></button>
            </div>
          </div>
          <div className="cv-timeline-track"><i style={{ left: `${duration ? segment.start / duration * 100 : 0}%`, width: `${duration ? Math.max(0, (segment.end - segment.start) / duration * 100) : 0}%` }}/></div>
        </div>)}
      </div>
      <div className="cv-timeline-summary"><span>{segments.length} clips in sequence</span><strong>{formatTime(totalDuration)} total</strong></div>
      <p className="cv-tool-note">Clip order in this list is the final playback order. Final recap export replaces source audio with Thiha narration and rebuilds subtitle timings from each generated speech cue.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>03</span><div><h2>Prepare narration and subtitles</h2><p>Thiha အသံနဲ့ စာတန်းကို စာကြောင်းတစ်ကြောင်းချင်း ကိုက်ညီအောင် အလိုအလျောက် ချိန်ညှိပေးပါတယ်။</p></div></div>
      <label className="cv-field-label" htmlFor="cv-final-narration">မြန်မာဇာတ်ညွှန်း / စကားပြောစာသား</label>
      <textarea id="cv-final-narration" className="cv-field" rows={6} value={narrationText} onChange={event => setNarrationText(event.target.value)} placeholder={"ကျော်: မင်းဘယ်ကိုသွားမလို့လဲ။\nမေ: ကျွန်မ အိမ်ပြန်မလို့ပါ။\nကျော်: ဒါဆို ငါလည်းလိုက်ခဲ့မယ်။"} />
      <label className="cv-field-label" htmlFor="cv-speaker-voices">ဇာတ်ကောင်အလိုက် အသံသတ်မှတ်ရန်</label>
      <textarea id="cv-speaker-voices" className="cv-field" rows={3} value={speakerVoiceText} onChange={event => setSpeakerVoiceText(event.target.value)} placeholder={"ကျော်=Thiha\nမေ=Nilar"} />
      <p className="cv-tool-note">ဇာတ်ညွှန်းထဲက နာမည်နဲ့ ဒီနေရာက နာမည်ကို တစ်ထပ်တည်းရေးပါ။ ဥပမာ ကျော်: စကားပြောစာသား၊ မေ: စကားပြောစာသား။ အသံသတ်မှတ်ချက်မှာ နာမည်=Thiha သို့မဟုတ် နာမည်=Nilar ဟုရေးပါ။ နာမည်မပါသော စာကြောင်းများကို မူလရွေးထားသောအသံဖြင့် ဖတ်ပါမယ်။</p>
      <label className="cv-upload-zone cv-subtitle-upload">
        <Subtitles size={22}/><strong>Import narration script (TXT) or subtitles (SRT/VTT)</strong><span>TXT ဇာတ်ညွှန်းကို တိုက်ရိုက်ထည့်နိုင်ပါတယ်။ စကားပြောသူအမည်ပါရင် Thiha/Nilar အသံကို အလိုအလျောက်ရွေးပြီး စာတန်း Timing ကို ပြန်ချိန်ပါမယ်။ SRT/VTT ရှိရင်လည်း ဆက်သုံးနိုင်ပါတယ်။</span>
        <input type="file" accept=".txt,.srt,.vtt,text/plain,text/vtt,application/x-subrip" onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) { setSubtitleMessage("Subtitle file must be under 5 MB."); return; }
          const reader = new FileReader();
          reader.onload = () => {
            const source = String(reader.result || "");
            if (/\.txt$/i.test(file.name) || file.type === "text/plain") {
              const script = source.replace(/^\uFEFF/, "").trim();
              const generated = buildNarrationCues(script);
              setNarrationText(script);
              setSubtitleCues([]);
              setSubtitleMessage(generated.length ? "TXT ဇာတ်ညွှန်းထည့်ပြီးပါပြီ။ Export လုပ်ချိန်မှာ စာကြောင်း " + generated.length + " ကြောင်းအဖြစ် အလိုအလျောက်ခွဲပါမယ်။" : "စာကြောင်း ၂၀၀ ထက်ကျော်နေခြင်း သို့မဟုတ် စာသားဗလာဖြစ်နေခြင်းကြောင့် Import မအောင်မြင်ပါ။");
              return;
            }
            const cues = parseSubtitleFile(source);
            setSubtitleCues(cues);
            if (cues.length && !narrationText.trim()) setNarrationText(cues.map(cue => cue.text).join("\n"));
            setSubtitleMessage(cues.length ? cues.length + " စာကြောင်း ထည့်ပြီးပါပြီ။ Thiha/Nilar အသံတစ်ကြောင်းချင်းစီရဲ့ တကယ့်ကြာချိန်အတိုင်း စာတန်း Timing ကို ပြန်တွက်ပါမယ်။" : "No valid timed SRT/VTT cues found.");
          };
          reader.onerror = () => setSubtitleMessage("Could not read subtitle file.");
          reader.readAsText(file);
        }}/>
      </label>
      {subtitleMessage && <p className="cv-import-message" role="status">{subtitleMessage}</p>}
      <div className="cv-subtitle-controls" aria-label="Subtitle display settings">
        <div className="cv-subtitle-control-group">
          <span className="cv-field-label">စာတန်းထိုး ဖွင့် / ပိတ်</span>
          <button type="button" className={"cv-button " + (subtitleEnabled ? "cv-button--primary" : "cv-button--secondary")} aria-pressed={subtitleEnabled} onClick={() => setSubtitleEnabled(value => !value)}>{subtitleEnabled ? "စာတန်းထိုး ON" : "စာတန်းထိုး OFF"}</button>
        </div>
        <div className="cv-subtitle-control-group">
          <span className="cv-field-label">စာတန်းအရွယ်အစား</span>
          <div className="cv-tool-actions">
            <button type="button" className={"cv-button " + (subtitleSizeLevel === "1L" ? "cv-button--primary" : "cv-button--secondary")} aria-pressed={subtitleSizeLevel === "1L"} onClick={() => setSubtitleSizeLevel("1L")}>1L</button>
            <button type="button" className={"cv-button " + (subtitleSizeLevel === "2L" ? "cv-button--primary" : "cv-button--secondary")} aria-pressed={subtitleSizeLevel === "2L"} onClick={() => setSubtitleSizeLevel("2L")}>2L</button>
          </div>
        </div>
      </div>
      <p className="cv-tool-note">{subtitleEnabled ? "စာတန်းထိုးကို ဗီဒီယိုပေါ်တွင် ထည့်သွင်းပါမယ်။" : "စာတန်းထိုးကို ဗီဒီယိုပေါ်တွင် မပြပါ။ SRT ဖိုင်ကိုတော့ သီးခြားထုတ်ပေးပါမယ်။"} 2L သည် 1L ထက် ပိုကြီးသော စာလုံးအရွယ်အစားဖြစ်ပါတယ်။</p>
      {subtitleCues.length > 0 && <p className="cv-tool-note">{subtitleCues.length} subtitle cues ready · စာသား Unicode ကို normalize လုပ်ပြီး အသံနဲ့ Timing ကိုက်ညီအောင် ထုတ်ပါမယ်။</p>}
      {!subtitleCues.length && narrationText.trim() && <p className="cv-tool-note">TXT / pasted script mode · {buildNarrationCues(narrationText).length || "200 ကျော်"} narration cues will be generated automatically.</p>}
    </section>
    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>04</span><div><h2>Export final Movie Recap MP4</h2><p>Render selected video clips, speaker-matched Thiha/Nilar narration, and burned-in Burmese subtitles into one MP4.</p></div></div>
      <button className="cv-button cv-button--primary" onClick={exportTimeline} disabled={!video || !segments.length || !narrationText.trim() || jobStatus === "processing" || jobStatus === "starting"}><Scissors size={15}/>{jobStatus === "processing" || jobStatus === "starting" ? "Rendering..." : "Export final recap MP4"}</button>
      {jobStatus === "processing" && <div className="cv-transfer-progress"><div><span><span className="cv-spinner"/> FFmpeg timeline render</span><strong>{jobProgress}%</strong></div><progress max="100" value={jobProgress}/></div>}
      {jobMessage && <p className="cv-import-message" role="status">{jobMessage}</p>}
      {exported && <a className="cv-button cv-button--secondary cv-timeline-download" href={exported.url} download={exported.filename}><Download size={16}/> Download final MP4 · {(exported.size / (1024 * 1024)).toFixed(1)} MB</a>}
    </section>
    <div className="cv-studio-next"><Clapperboard size={22}/><div><strong>Next production tools</strong><p>Thiha က SRT ထဲက စာကြောင်းတစ်ကြောင်းချင်း ဖတ်ပါမယ်။ စာတန်းနဲ့ အသံစာသား မတူရင် Export ကို ရပ်ပြီး ပြင်ဆင်ရန် သတိပေးပါမယ်.</p></div></div>
    <Link className="cv-back" to="/studio">← Back to Recap Studio</Link>
  </div>;
}
