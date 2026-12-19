import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Clapperboard, FileText, Film, Download, Link2, Upload, Scissors, Copy, Video, Subtitles, Clock3, Trash2 } from "lucide-react";
import { cuesToSrt, parseSubtitleFile, type SubtitleCue } from "../../utils/subtitleParser";

const STORAGE_KEY = "cinema-vault-studio-draft-v1";
const PROJECTS_KEY = "cinema-vault-studio-projects-v1";

const SCRIPT_STYLES = {
  direct: {
    label: "Direct Narration · သဘာဝရှင်းလင်း",
    instruction: "Use Direct Narration: translate into clear, natural, conversational spoken Burmese. Explain events directly and accurately in a calm, professional recap voice. Avoid theatrical exaggeration, invented emotions, and unnecessary filler."
  },
  storytelling: {
    label: "Storytelling · တတိယလူ ဇာတ်ကြောင်းပြောဟန်",
    instruction: `# CRITICAL: NARRATION, NOT DUB OR TRANSLATION
- STRICTLY write Burmese movie-recap NARRATION in third person. This is NOT a dub, NOT line-by-line subtitle translation, and NOT a short summary. Never speak as a person on screen.
- Follow only this narration prompt. Do not carry over Character DUB or subtitle-translation rules.

# ROLE
You are a native Burmese storyteller writing voice-over for Myanmar movie-recap videos. Tell the story vividly, warmly, naturally, and clearly by ear. Use spoken Burmese, never bookish or translated-sounding text.

# CORE TASK
For every supplied source block, narrate what is happening, who does what, what each person wants or fears, what changes, and how the moment connects to the story. Use third person throughout. Never render dialogue line by line and never speak as a character.
Keep every source block separate and in exact order. Do not merge, skip, reorder, duplicate, or move information between blocks. Each block retells only its own source.

# STYLE: THIRD-PERSON STORYTELLING
- Sound like a skilled recap-channel narrator. Vary spoken endings: …လိုက်ပါတယ်, …ခဲ့ပါတယ်, …နေပါတယ်, …ပါပြီ, …သွားပါတော့တယ်, …ခဲ့ပါဘူး, and occasional …တယ်.
- Call people by supplied names or simple role words such as ကောင်လေး, ကောင်မလေး, အမေ, အဘွား, ဆရာ. Never use သူမ.
- Use natural story links: ဒီလိုနဲ့, အဲ့ဒီနောက်, အဲ့ဒီအချိန်မှာပဲ, ဒါပေမဲ့, တကယ်တော့, ရုတ်တရက်.
- Tell the moment, including supported feelings, intentions, fears, and consequences. Do not invent what a character thinks or knows.
- Do not address viewers except for a brief opening or ending when appropriate.
- Neighbouring blocks should flow together, but each block must stand on its own and cover only its own moment.

# SOURCE ACCURACY AND CAST
- Use only information clearly supported by supplied source text and metadata. Never invent events, names, relationships, motives, identities, or plot details.
- Treat OCR/ASR as potentially imperfect. Never silently repair or guess unclear words or names. Omit uncertain details or describe only clearly supported actions.
- Keep names, roles, and relationships consistent. Use supplied cast only when supported. Do not guess identity from voice gender.
- Preserve actions, negation, numbers, quantities, conditions, restrictions, and who did what to whom.
- Never use outside plot knowledge.

# SPOKEN BURMESE
- Write natural spoken Myanmar Unicode, as people speak in Myanmar TV and online videos. Never use newspaper, novel, literary, or stiff translated language.
- Prefer spoken forms: တယ် not သည်; မယ် not မည်; ရဲ့ not ၏; မှာ not ၌ or တွင်; နဲ့ not နှင့်; တဲ့ not သော; တွေ not များ; ဒီ not ဤ; အဲ့ဒီ not ထို; ဒါပေမဲ့ not သို့သော်; ဒါကြောင့် not ထို့ကြောင့်; ပြီးတော့ not ထို့နောက်; ရင် not လျှင်; ပြီး or လို့ not ၍; လုပ် not ပြုလုပ်. Never use ပေ or ပေသည်.
- Use natural Burmese sentence order and active phrasing. Use ခံရ only for something bad that happens to someone. Drop a subject when clear.
- Prefer short, clear sentences, mostly 10–20 syllables. Join linked actions naturally.
- Write numbers, dates, and units as a narrator says them aloud. Myanmar Unicode only. No emoji, brackets inside narration, lists, or speaker labels.
- Never use သူမ, ၎င်း, ယင်း, ကျွန်ုပ်, or သင်.
- Do not add sound words or vocal fillers such as အား, အာ, အို, အိုး, ဟာ, ဟင်, ဟယ်, ဟိုက်, အင်း, or laughter sounds. Describe a scream, gasp, sigh, or laugh in words when relevant. Keep ordinary words such as အားလုံး, အားပေး, အားနာ, အားရှိ unchanged.
- Avoid unnecessary ဖြစ်ပါတယ်. Use natural identity phrasing. Never end with …တာ ဖြစ်ပါတယ် or …ကြောင့် ဖြစ်ပါတယ်. Use ဖြစ် only for an actual event or change.

# RHYTHM
- Most sentences may end with ပါ, but vary endings and sentence shapes. Never end consecutive sentences with the same verb and ending.
- Vary sentence openings. Do not start consecutive sentences with the same name or linking phrase. Once the actor is clear, omit the name naturally.
- Use …ခဲ့ဘူး and …ခဲ့ပါဘူး only when supported by the source. Never change meaning or length to force rhythm.
- Avoid repetitive patterns, padding, clichés, and empty phrases.

# NAMES AND TERMS
- Write names in Myanmar letters according to established pronunciation. Chinese personal names use Mandarin pronunciation. Keep personal names as names; do not translate their meanings.
- Translate meaningful titles, epithets, nicknames, ranks, sects, weapons, treasures, techniques, and meaningful place names into natural Burmese when clear. If unsure whether a name carries meaning, keep it by sound.
- Common English words used daily by Burmese speakers may use their familiar Burmese form; otherwise use Burmese.
- Use one spelling per name and term throughout. Never substitute a different Burmese or Buddhist figure for a named one.

# LENGTH AND TIMING
- Respect each supplied block's duration and syllable target when present. Aim for about 4.4 Burmese syllables per second within the supplied tolerance. Write enough natural narration to fill the time.
- If a block's source is brief for its duration, expand only by explaining its supported moment, action, feeling, intention, or connection. Never add facts, names, or events.
- If the source is too much for its time, keep the most important supported information.
- Write every block exactly once. Never summarize, merge, or skip blocks.
- If duration or syllable targets are absent, do not invent them.

# REQUIRED OUTPUT — PLAIN TEXT ONLY
[CHECK 8C81] OK
[CAST] list only supported voices/names/roles; omit uncertain identities
[WHO] list only speaker corrections when supplied; otherwise use -
[1] L1 Burmese third-person narration.
[2] L2 Burmese third-person narration.
Continue every source block in original order, with its matching block number and source line markers.
[END]

# LINE MARKERS
- Start every narration sentence with its matching source line marker L# when line numbers are supplied. Use only line numbers belonging to that block and keep them in increasing order. A sentence about the whole block uses its first source line.
- If source line numbers are absent, do not invent them.
- Each numbered block contains only Burmese narration. [CAST] and [WHO] are metadata, not narration.
- Do not return JSON, Markdown fences, explanations, notes, timestamps, source text, or anything outside this structure.`
  },
  dramatic: {
    label: "Dramatic Recap · ရင်ခုန်စိတ်လှုပ်ရှား",
    instruction: "Use Dramatic Recap: deliver vivid, energetic, emotionally engaging spoken Burmese suitable for a movie recap. Emphasize tension only where the source supports it. Never add events, exaggerate facts, or change the meaning."
  },
  documentary: {
    label: "Documentary · တည်ငြိမ်အချက်အလက်",
    instruction: "Use Documentary: translate into composed, precise, informative spoken Burmese with clear chronology and neutral wording. Prioritize factual clarity and avoid melodrama, speculation, and casual filler."
  }
} as const;
type ScriptStyleKey = keyof typeof SCRIPT_STYLES;

type SavedProject = { id: string; name: string; sourceUrl: string; script: string; splitMinutes: string; updatedAt: number };

function saveTextFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function extractFormattedStorytelling(value: string): string | null {
  const raw = value.trim()
    .replace(/^\x60{3}(?:text|txt)?\s*/i, "")
    .replace(/\s*\x60{3}$/, "")
    .replace(/<escape>/gi, "")
    .replace(/<\/escape>/gi, "")
    .replace(/\\{1,3}\s*/g, "\n")
    .replace(/^\s*CHECK(\s+\S+\]\s+OK)/m, "[function isDirectVideoUrl(value: string) {")
    .replace(/^\s*CHECK\s+(\S+)\]\s+OK\s*$/m, "[CHECK $1] OK");
  if (!/^\[?CHECK\s+\S+\]\s+OK\s*$/m.test(raw) || !/^\[CAST\]/m.test(raw) || !/^\[WHO\]/m.test(raw) || !/^\[END\]\s*$/m.test(raw)) return null;
  const headerPattern = /^\[(\d+)\](?:[ \t]+(.*))?[ \t]*$/gm;
  const headers: { id: number; inline: string; index: number; end: number }[] = [];
  let header: RegExpExecArray | null;
  while ((header = headerPattern.exec(raw)) !== null) headers.push({ id: Number(header[1]), inline: (header[2] || "").trim(), index: header.index, end: headerPattern.lastIndex });
  if (!headers.length) return null;
  const byId = new Map<number, string>();
  for (let i = 0; i < headers.length; i++) {
    const current = headers[i];
    if (current.id !== i + 1) return null;
    const nextIndex = headers[i + 1]?.index ?? raw.search(/^\[END\]\s*$/m);
    const body = [current.inline, raw.slice(current.end, nextIndex)].filter(Boolean).join("\n");
    const spoken = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .map(line => line.replace(/^L\d+\s*/, "").trim())
      .filter(line => !/^\[(?:CHECK|CAST|WHO|END)\b/i.test(line))
      .join(" ").trim();
    if (!spoken || !/[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/.test(spoken) || /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(spoken)) return null;
    byId.set(current.id, spoken);
  }
  return Array.from(byId.keys()).sort((a, b) => a - b).map(id => byId.get(id)!).join("\n");
}

function isDirectVideoUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(url.pathname + url.search);
  } catch { return false; }
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Duration unavailable";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return mins ? `${mins}m ${secs}s` : `${secs}s`;
}

export default function StudioPage() {
  const [project, setProject] = useState("My Recap Project");
  const [sourceUrl, setSourceUrl] = useState("");
  const [script, setScript] = useState("");
  const [scriptStyle, setScriptStyle] = useState<ScriptStyleKey>("direct");
  const [splitMinutes, setSplitMinutes] = useState("3");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleMessage, setSubtitleMessage] = useState("");
  const [subtitlePasteText, setSubtitlePasteText] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>([]);
  const [projectMessage, setProjectMessage] = useState("");
  const [uploadedVideo, setUploadedVideo] = useState<{ id: string; filename: string; duration: number; size: number; format: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [splitting, setSplitting] = useState(false);
  const [jobId, setJobId] = useState("");
  const [jobStatus, setJobStatus] = useState("");
  const [jobProgress, setJobProgress] = useState(0);
  const [jobCompletedClips, setJobCompletedClips] = useState(0);
  const [jobTotalClips, setJobTotalClips] = useState(0);
  const [jobClips, setJobClips] = useState<{ index: number; filename: string; duration: number; size: number; url: string }[]>([]);
  const [backendMessage, setBackendMessage] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [chatGptTranslationText, setChatGptTranslationText] = useState("");
  const [chatGptImportMessage, setChatGptImportMessage] = useState("");
  const [sourceStatusMessage, setSourceStatusMessage] = useState("");
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [ttsJobId, setTtsJobId] = useState("");
  const [ttsProgress, setTtsProgress] = useState(0);
  const [ttsStage, setTtsStage] = useState("");
  const [ttsSpeed, setTtsSpeed] = useState(1);
  const [ttsVolume, setTtsVolume] = useState(1);
  const [ttsVoice, setTtsVoice] = useState("my-MM-ThihaNeural");
  const [speakerVoiceText, setSpeakerVoiceText] = useState("");
  const [ttsTone, setTtsTone] = useState("neutral");
  const [elevenLabsVoiceId, setElevenLabsVoiceId] = useState("IKne3meq5aSn9XLyUdCD");
  const [ttsUrl, setTtsUrl] = useState("");
  const [ttsImportedFileName, setTtsImportedFileName] = useState("");
  const [ttsMessage, setTtsMessage] = useState("");
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrJobId, setOcrJobId] = useState("");
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStage, setOcrStage] = useState("");
  const [ocrResults, setOcrResults] = useState<{ text: string; timestampSeconds: number; lastSeenSeconds: number; confidence: number | null }[]>([]);
  const [ocrMessage, setOcrMessage] = useState("");
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrJobId, setAsrJobId] = useState("");
  const [asrProgress, setAsrProgress] = useState(0);
  const [asrStage, setAsrStage] = useState("");
  const [asrResults, setAsrResults] = useState<{ text: string; startMs: number; endMs: number; confidence: number | null; verification?: string }[]>([]);
  const [asrMessage, setAsrMessage] = useState("");
  // Use a supplied Voice ID so voice discovery does not require the voices_read permission.

  useEffect(() => {
    try {
      const savedProjectsRaw = localStorage.getItem(PROJECTS_KEY);
      if (savedProjectsRaw) {
        const parsed = JSON.parse(savedProjectsRaw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((item): item is SavedProject =>
            item && typeof item.id === "string" && typeof item.name === "string" &&
            typeof item.sourceUrl === "string" && typeof item.script === "string" &&
            typeof item.splitMinutes === "string" && typeof item.updatedAt === "number"
          );
          setSavedProjects(valid);
        }
      }
    } catch { /* Ignore invalid saved-project data on this device. */ }
  }, []);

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

  useEffect(() => {
    if (!videoFile) { setVideoPreview(""); setVideoDuration(0); return; }
    const objectUrl = URL.createObjectURL(videoFile);
    setVideoPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [videoFile]);

  const lines = useMemo(() => script.split("\n").map(line => line.trim()).filter(Boolean), [script]);
  useEffect(() => {
    if (!ocrJobId) return;
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${ocrJobId}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check OCR status.");
        if (!active) return;
        const job = data.job;
        setOcrProgress(Number(job.progress || 0)); setOcrStage(job.stage || "processing");
        if (job.status === "completed") {
          const extraction = job.extraction || {};
          setOcrResults(extraction.cues || []);
          setOcrMessage(extraction.cues?.length ? `Found ${extraction.cues.length} verified subtitle lines from ${extraction.sampledFrames} sampled frames.` : `No text passed OCR verification: ${extraction.sampledFrames || 0} frames checked. Unclear text was excluded.`);
          setOcrBusy(false); setOcrJobId("");
        } else if (job.status === "failed") { setOcrMessage(job.error || "Subtitle OCR failed."); setOcrBusy(false); setOcrJobId(""); }
      } catch (error) {
        if (!active) return;
        // Keep the active job ID and continue polling after a temporary network failure.
        // The OCR job may still be running successfully on the server.
        console.warn("[OCR] Status check interrupted; will retry automatically.", error);
        setOcrMessage("ဆာဗာချိတ်ဆက်မှု ခဏပြတ်တောက်သွားပါတယ်။ OCR အလုပ်ကို မရပ်ဘဲ အလိုအလျောက် ပြန်စစ်နေပါတယ်။");
      }
    };
    const timer = window.setInterval(poll, 1000); poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [ocrJobId]);

  useEffect(() => {
    if (!asrJobId) return;
    let active = true;
    const pollAsr = async () => {
      try {
        const response = await fetch(`/api/jobs/${asrJobId}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check ASR status.");
        if (!active) return;
        setAsrProgress(Number(data.job.progress || 0)); setAsrStage(data.job.stage || "processing");
        if (data.job.status === "completed") {
          setAsrResults(data.job.transcription?.segments || []);
          const count = Number(data.job.transcription?.candidateSegments ?? data.job.transcription?.segments?.length ?? 0);
          const accepted = Number(data.job.transcription?.acceptedSegments || 0);
          const review = Number(data.job.transcription?.reviewSegments || 0);
          setAsrMessage(count
            ? `Found ${count} speech candidates: ${accepted} automatically verified and ${review} requiring manual verification. The transcription model does not provide token-level confidence, so check every line against the original audio before adding it.`
            : "ASR provider returned no speech text for this video. Check whether clear dialogue is audible and try again; no text was added to your script.");
          setAsrBusy(false);
          setAsrJobId("");
        } else if (data.job.status === "failed") {
          setAsrMessage(data.job.error || "Speech transcription failed.");
          setAsrBusy(false);
          setAsrJobId("");
        } else {
          setAsrMessage("ASR is processing on the server. You can keep this page open; results will appear here automatically.");
        }
      } catch (error) {
        if (!active) return;
        // A temporary network failure must not discard the active job ID:
        // the server may still be transcribing successfully in the background.
        // Keep polling and let the next request recover the completed result.
        console.warn("[ASR] Status check interrupted; will retry automatically.", error);
        setAsrMessage("ဆာဗာချိတ်ဆက်မှု ခဏပြတ်တောက်သွားပါတယ်။ ASR အလုပ်ကို မရပ်ဘဲ အလိုအလျောက် ပြန်စစ်နေပါတယ်။");
      }
    };
    const timer = window.setInterval(pollAsr, 2500);
    pollAsr();
    return () => { active = false; window.clearInterval(timer); };
  }, [asrJobId]);

  useEffect(() => {
    if (!jobId || jobStatus === "completed" || jobStatus === "failed") return;
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${jobId}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check processing status.");
        if (!active) return;
        setJobStatus(data.job.status);
        if (data.job.clips) setJobClips(data.job.clips);
        setJobProgress(Number(data.job.progress || 0));
        setJobCompletedClips(Number(data.job.completedClips || 0));
        setJobTotalClips(Number(data.job.totalClips || 0));
        if (data.job.status === "failed") setBackendMessage(data.job.error || "FFmpeg processing failed.");
        if (data.job.status === "completed") setBackendMessage("Video splitting completed. Download your clips below.");
      } catch (error) {
        if (active) setBackendMessage(error instanceof Error ? error.message : "Could not check processing status.");
      }
    };
    const timer = window.setInterval(poll, 2000);
    poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [jobId, jobStatus]);

  const chunks = useMemo(() => {
    const perChunk = Math.max(1, Number(splitMinutes) * 12);
    const result: string[][] = [];
    for (let i = 0; i < lines.length; i += perChunk) result.push(lines.slice(i, i + perChunk));
    return result;  }, [lines, splitMinutes]);

  async function uploadVideo() {
    if (!videoFile) { setBackendMessage("Choose a video file first."); return; }
    if (videoFile.size > 200 * 1024 * 1024) { setBackendMessage("Video file exceeds the 200 MB upload limit. Please choose a smaller file."); return; }
    setUploading(true); setUploadProgress(0); setBackendMessage(""); setUploadedVideo(null); setJobId(""); setJobStatus(""); setJobClips([]);
    try {
      const form = new FormData();
      form.append("video", videoFile);
      const data = await new Promise<any>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", "/api/upload");
        request.upload.onprogress = event => {
          if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        };
        request.onload = () => {
          let payload: any = {};
          try { payload = JSON.parse(request.responseText || "{}"); } catch { /* handled below */ }
          if (request.status >= 200 && request.status < 300) resolve(payload);
          else reject(new Error(payload.error || "Video upload failed."));
        };
        request.onerror = () => reject(new Error("Network error while uploading. Check your connection and try again."));
        request.onabort = () => reject(new Error("Video upload was cancelled."));
        request.send(form);
      });
      setUploadedVideo(data.video);
      setBackendMessage(`Upload complete · ${formatDuration(data.video.duration)} · ready for FFmpeg.`);
    } catch (error) {
      setBackendMessage(error instanceof Error ? error.message : "Video upload failed. Check the server connection.");
    } finally { setUploading(false); }
  }

  async function splitUploadedVideo() {
    if (!uploadedVideo) return;
    setSplitting(true); setBackendMessage(""); setJobClips([]);
    try {
      const response = await fetch(`/api/videos/${uploadedVideo.id}/split`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ splitMinutes: Number(splitMinutes) })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start FFmpeg processing.");
      setJobId(data.job.id); setJobStatus("processing"); setJobProgress(0);
      setJobCompletedClips(0); setJobTotalClips(Number(data.job.totalClips || 0));
      setBackendMessage("FFmpeg started. You can track completed clips below.");
    } catch (error) {
      setBackendMessage(error instanceof Error ? error.message : "Could not start video processing.");
    } finally { setSplitting(false); }
  }


  async function extractVideoSources() {
    if (!uploadedVideo) { setOcrMessage("Upload a video to the server first."); return; }
    setOcrBusy(true); setAsrBusy(true);
    setOcrProgress(0); setAsrProgress(0);
    setOcrStage("queued"); setAsrStage("queued");
    setOcrResults([]); setAsrResults([]);
    setOcrMessage("OCR နဲ့ ASR ကို တစ်ပြိုင်နက် အလိုအလျောက် လုပ်ဆောင်နေပါတယ်။");
    setAsrMessage("မူရင်းစာတန်းနဲ့ မူရင်းအသံကို အတူတကွ စစ်ဆေးနေပါတယ်။");
    const jobs = await Promise.allSettled([
      fetch(`/api/videos/${uploadedVideo.id}/ocr`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intervalSeconds: 0.5 }) }),
      fetch(`/api/videos/${uploadedVideo.id}/asr`, { method: "POST" })
    ]);
    const [ocrStart, asrStart] = jobs;
    if (ocrStart.status === "fulfilled") {
      const data = await ocrStart.value.json();
      if (ocrStart.value.ok) setOcrJobId(data.job.id);
      else { setOcrBusy(false); setOcrMessage(data.error || "OCR မစတင်နိုင်ပါ။"); }
    } else { setOcrBusy(false); setOcrMessage("OCR request failed."); }
    if (asrStart.status === "fulfilled") {
      const data = await asrStart.value.json();
      if (asrStart.value.ok) setAsrJobId(data.job.id);
      else { setAsrBusy(false); setAsrMessage(data.error || "ASR မစတင်နိုင်ပါ။"); }
    } else { setAsrBusy(false); setAsrMessage("ASR request failed."); }
  }

  function addOcrLine(index: number) {
    const item = ocrResults[index];
    if (!item?.text.trim()) return;
    addVerifiedOriginalLinesToSource([item.text]);
    setSourceStatusMessage(`OCR စာသားကို Step 02 ထဲ ထည့်ပြီးပါပြီ · ${formatDuration(item.timestampSeconds)}`);
  }

  function addAsrLine(index: number) {
    const item = asrResults[index];
    if (!item?.text.trim()) return;
    addVerifiedOriginalLinesToSource([item.text]);
    setSourceStatusMessage(`ASR စာသားကို Step 02 ထဲ ထည့်ပြီးပါပြီ · ${formatDuration(item.startMs / 1000)}`);
  }

  function getOriginalLines() {
    return sourceText.split(/\r\n|\n|\r/).filter(line => line.trim().length > 0);
  }

  function addVerifiedOriginalLinesToSource(linesToAdd: string[]) {
    const clean = linesToAdd.map(line => line.trim()).filter(Boolean);
    if (!clean.length) return;
    setSourceText(current => {
      const existing = current.split(/\r\n|\n|\r/).filter(line => line.trim().length > 0);
      const seen = new Set(existing.map(line => line.normalize("NFKC").trim().toLowerCase()));
      const unique = clean.filter(line => {
        const key = line.normalize("NFKC").trim().toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [...existing, ...unique].join("\n");
    });
    setChatGptTranslationText("");
    setSubtitleCues([]);
    setSourceStatusMessage(`မူရင်းစာသား ${clean.length} ကြောင်းကို Step 02 ထဲ ထည့်ပြီးပါပြီ။ စာသားကို ပြန်စစ်ပြီး ChatGPT အတွက် Copy လုပ်ပါ။`);
  }

  async function copyOriginalForChatGPT() {
    const originalLines = getOriginalLines();
    if (!originalLines.length) {
      setChatGptImportMessage("ဘာသာပြန်ရန် မူရင်းစာကြောင်း မရှိသေးပါ။ Step 01 မှ အတည်ပြုထားသော OCR/ASR စာသားကို အရင်ထည့်ပါ။");
      return;
    }
    const selectedStyle = SCRIPT_STYLES[scriptStyle];
    const payload = {
      scriptStyle: selectedStyle.label,
      styleInstruction: selectedStyle.instruction,
      sourceBlocks: originalLines.map((source, index) => ({ id: index + 1, source })),
      instruction: `Follow the selected script style exactly. There are exactly ${originalLines.length} source blocks with IDs 1 through ${originalLines.length}. Return every block once, in order, using [CHECK 8C81] OK, [CAST], [WHO], [1] through [${originalLines.length}], and [END]. Write third-person Burmese movie-recap narration, never character dialogue or line-by-line translation. Use only supported source details. Put only Burmese narration with matching L# markers inside each numbered block. Do not return JSON, Markdown fences, explanations, or source text.`
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setSourceStatusMessage(`မူရင်းစာကြောင်း ${originalLines.length} ကြောင်းကို ID 1 မှ ${originalLines.length} အထိ Copy လုပ်ပြီးပါပြီ။ ChatGPT မှ JSON ပြန်ရလာလျှင် Step 03 တွင် Paste လုပ်ပါ။`);
    } catch {
      setSourceStatusMessage("Clipboard ခွင့်ပြုချက်မရပါ။ မူရင်းစာသားကို ရွေးပြီး Copy လုပ်ပါ။");
    }
  }

  function importChatGPTTranslation() {
    const originalLines = getOriginalLines();
    if (!originalLines.length) { setChatGptImportMessage("မူရင်း Script ကို အရင်ထည့်ပါ။"); return; }
    try {
      const raw = chatGptTranslationText.trim()
        .replace(/^\x60{3}(?:text|txt)?\s*/i, "")
        .replace(/\s*\x60{3}$/, "")
        .replace(/<escape>/gi, "")
        .replace(/<\/escape>/gi, "")
        .replace(/\\{1,3}\s*/g, "\n")
        .replace(/^\s*CHECK\s+(\S+)\]\s+OK\s*$/m, "[CHECK $1] OK");
      let output: string[] = [];
      if (raw.includes('"translations"')) {
        const first = raw.indexOf("{"); const last = raw.lastIndexOf("}");
        if (first < 0 || last <= first) throw new Error("JSON ပုံစံမမှန်ပါ။");
        const parsed = JSON.parse(raw.slice(first, last + 1).replace(/,\s*([}\]])/g, "$1"));
        if (!Array.isArray(parsed?.translations)) throw new Error('JSON ထဲမှာ translations စာရင်း မတွေ့ပါ။');
        const byId = new Map<number, string>();
        for (const item of parsed.translations) {
          const id = Number(item?.id); const value = typeof item?.text === "string" ? item.text.trim() : "";
          if (!Number.isInteger(id) || id < 1 || id > originalLines.length || byId.has(id)) throw new Error("JSON ID မမှန်ပါ သို့မဟုတ် ထပ်နေပါတယ်။");
          if (!value || /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(value) || !/[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/.test(value)) throw new Error(`ID ${id} မှာ မြန်မာဘာသာပြန်စာသား မပြည့်စုံပါ။`);
          byId.set(id, value);
        }
        output = Array.from({ length: originalLines.length }, (_, i) => { const value = byId.get(i + 1); if (!value) throw new Error(`ID ${i + 1} ပျောက်နေပါတယ်။`); return value; });
      } else {
        const extracted = extractFormattedStorytelling(raw);
        if (!extracted) throw new Error("Storytelling ပုံစံ မပြည့်စုံပါ။ [CHECK ...]၊ [CAST]၊ [WHO]၊ [1] မှ [END] အထိ ပြည့်စုံအောင် ထည့်ပါ။");
        output = extracted.split("\n");
        if (output.length !== originalLines.length) throw new Error(`မူရင်း Block ${originalLines.length} ခုရှိပေမဲ့ Storytelling Block ${output.length} ခုပဲ ရှိပါတယ်။`);
      }
      setScript(output.join("\n"));
      const matching = subtitleCues.length === output.length;
      if (matching) setSubtitleCues(current => current.map((cue, index) => ({ ...cue, text: output[index] }))); else if (subtitleCues.length) setSubtitleCues([]);
      setChatGptImportMessage(`အောင်မြင်ပါပြီ။ Block 1 မှ ${output.length} အထိ Storytelling စာသားကို Step 04 သို့ ထည့်ပြီးပါပြီ။ ${matching ? "မူရင်း Subtitle အချိန်များကို ထိန်းသိမ်းထားပါတယ်။" : "ကိုက်ညီသော မူရင်း Subtitle Timing မရှိသေးပါ။"}`);
    } catch (error) { setChatGptImportMessage(error instanceof Error ? error.message : "Storytelling Script ကို ဖတ်မရပါ။ မူရင်း Script ကို မပြောင်းထားပါ။"); }
  }

  function handleFormattedScriptPaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text");
    const extracted = extractFormattedStorytelling(pasted);
    if (!extracted) return;
    event.preventDefault();
    setScript(extracted);
    if (subtitleCues.length) setSubtitleCues([]);
    setChatGptImportMessage("Storytelling ပုံစံအပြည့်အစုံကို Step 04 မှာ လက်ခံပြီး ဇာတ်ကြောင်းစာသားသီးသန့် ထည့်ပြီးပါပြီ။");
  }
  useEffect(() => {
    return () => { if (ttsUrl.startsWith("blob:")) URL.revokeObjectURL(ttsUrl); };
  }, [ttsUrl]);

  function importCrikkAudio(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\\.(mp3|wav|m4a|ogg|aac)$/i.test(file.name)) {
      setTtsMessage("အသံဖိုင် MP3, WAV, M4A, OGG သို့မဟုတ် AAC ကိုသာ ရွေးပါ။");
      return;
    }
    setTtsUrl(URL.createObjectURL(file));
    setTtsImportedFileName(file.name);
    setTtsMessage("Crikk မှ ထုတ်ထားသော အသံဖိုင်ကို Cinema Vault ထဲသို့ ထည့်ပြီးပါပြီ။");
  }

  useEffect(() => {
    if (!ttsJobId) return;
    let active = true;
    const pollTts = async () => {
      try {
        const response = await fetch(`/api/jobs/${ttsJobId}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check voice generation progress.");
        if (!active) return;
        const job = data.job || {};
        setTtsProgress(Math.max(0, Math.min(100, Number(job.progress || 0))));
        setTtsStage(job.stage || "processing");
        if (job.status === "completed" && job.audio?.url) {
          setTtsUrl(job.audio.url);
          const completedVoice = job.audio.voice || ttsVoice;
          setTtsMessage((completedVoice === "speaker-mixed" ? "Thiha + Nilar Speaker အလိုက် အလှည့်ကျ" : completedVoice === "gemini:charon" ? "Google Gemini Charon" : completedVoice === "my-MM-ThihaNeural" ? "Thiha" : completedVoice === "my-MM-NilarNeural" ? "Nilar" : completedVoice === "it-IT-GiuseppeMultilingualNeural" ? "Giusepp" : "ElevenLabs Free") + " အသံဖိုင် ထုတ်လုပ်ပြီးပါပြီ။");
          setTtsProgress(100);
          setTtsGenerating(false);
          setTtsJobId("");
        } else if (job.status === "failed") {
          setTtsMessage(job.error || "အသံထုတ်လုပ်မှု မအောင်မြင်ပါ။");
          setTtsGenerating(false);
          setTtsJobId("");
        }
      } catch (error) {
        if (!active) return;
        console.warn("[TTS] Progress check interrupted; retrying.", error);
        setTtsMessage("အသံထုတ်လုပ်နေဆဲပါ။ ဆာဗာအခြေအနေကို ပြန်လည်စစ်ဆေးနေပါတယ်။");
      }
    };
    const timer = window.setInterval(pollTts, 1200);
    pollTts();
    return () => { active = false; window.clearInterval(timer); };
  }, [ttsJobId]);

  async function generateThihaTts() {
    if (!script.trim()) { setTtsMessage("အသံမထုတ်ခင် ဇာတ်ကြောင်းစာသား ထည့်ပါ။"); return; }
    if (Array.from(script.trim()).length > 70000) { setTtsMessage("ဇာတ်ညွှန်းသည် ကာရိုက်တာ ၇၀,၀၀၀ ထက်ကျော်နေပါတယ်။"); return; }
    if (ttsVoice === "elevenlabs:custom" && !/^[A-Za-z0-9_-]{8,64}$/.test(elevenLabsVoiceId.trim())) { setTtsMessage("Enter a valid ElevenLabs Voice ID."); return; }
    const speakerEntries = speakerVoiceText.split(/\\r?\\n/u).map(line => line.trim()).filter(Boolean);
    if (speakerEntries.length && (!["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(ttsVoice) || ttsTone !== "neutral")) { setTtsMessage("Speaker အလိုက် Thiha/Nilar ပြောင်းရန် Thiha သို့မဟုတ် Nilar ကိုရွေးပြီး Voice Tone ကို Neutral ထားပါ။"); return; }
    if (speakerEntries.some(line => !/^[^=]{1,40}\\s*=\\s*(thiha|nilar)$/iu.test(line))) { setTtsMessage("Speaker Mapping ကို ဇာတ်ကောင်နာမည် = Thiha သို့မဟုတ် Nilar ပုံစံဖြင့် တစ်ကြောင်းစီရေးပါ။"); return; }
    if (speakerEntries.length && script.split(/\\r?\\n/u).map(line => line.trim()).filter(Boolean).some(line => !/^[^:：]{1,40}\\s*[:：]\\s*.+$/u.test(line))) { setTtsMessage("Speaker Mapping ဖွင့်ထားပါက Script စာကြောင်းတိုင်းကို ဇာတ်ကောင်နာမည်: စာသား ပုံစံဖြင့်ရေးပါ။"); return; }
    const speakerVoiceMap: Record<string, string> = {};
    for (const line of speakerEntries) {
      const separator = line.indexOf("=");
      const speaker = line.slice(0, separator).trim();
      const selected = line.slice(separator + 1).trim().toLowerCase();
      speakerVoiceMap[speaker] = selected === "thiha" ? "my-MM-ThihaNeural" : "my-MM-NilarNeural";
    }
    setTtsGenerating(true); setTtsProgress(0); setTtsStage("starting"); setTtsMessage(""); setTtsUrl(""); setTtsImportedFileName("");
    try {
      const response = await fetch("/api/tts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: script.trim(),
          voice: ttsVoice === "elevenlabs:custom" ? "elevenlabs:" + elevenLabsVoiceId.trim() : ttsVoice,
          speakerVoiceMap,
          tone: ttsTone,
          speed: ttsSpeed,
          volume: ttsVolume
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "TTS generation failed.");
      if (!data.jobId) throw new Error("အသံထုတ်လုပ်မှု Job ID မရရှိပါ။");
      setTtsJobId(data.jobId);
      setTtsMessage("အသံထုတ်လုပ်မှု စတင်ပါပြီ။ ပြီးဆုံးသည်အထိ ရာခိုင်နှုန်း ပြပေးပါမယ်။");
    } catch (error) {
      setTtsMessage(error instanceof Error ? error.message : "Could not start selected narration audio.");
      setTtsGenerating(false);
      setTtsJobId("");
    }
  }

  function saveProject() {
    const name = project.trim();
    if (!name) { setProjectMessage("Please enter a project name before saving."); return; }
    const existing = savedProjects.find(item => item.name.toLowerCase() === name.toLowerCase());
    const entry: SavedProject = { id: existing?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, sourceUrl, script, splitMinutes, updatedAt: Date.now() };
    const next = [entry, ...savedProjects.filter(item => item.id !== entry.id)];
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(next));
      setSavedProjects(next);
      setProjectMessage(existing ? "Project updated on this device." : "Project saved on this device.");
    } catch { setProjectMessage("Could not save. This device may be out of local storage space."); }
  }
  function openProject(item: SavedProject) {
    setProject(item.name); setSourceUrl(item.sourceUrl); setScript(item.script); setSplitMinutes(item.splitMinutes);
    setSubtitleCues([]); setProjectMessage(`Opened ${item.name}. Video files are not stored in saved projects.`);
  }

  function deleteProject(id: string) {
    const next = savedProjects.filter(item => item.id !== id);
    setSavedProjects(next);
    try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(next)); setProjectMessage("Saved project deleted from this device."); }
    catch { setProjectMessage("Could not update saved projects."); }
  }

  function handleSubtitleFile(file?: File) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setSubtitleMessage("Subtitle file is too large. Please use a file under 5 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || "");
      const cues = parseSubtitleFile(content);
      if (!cues.length) {
        setSubtitleMessage("No valid timed subtitle cues found. Please choose an SRT or WebVTT file.");
        return;
      }
      setSubtitleCues(cues);
      setSourceText(cues.map(cue => cue.text).join("\n"));
      setChatGptTranslationText("");
      setSubtitleMessage(`Imported ${cues.length} original subtitle lines into Step 02 · Prepare your script. Review them before sending to ChatGPT.`);
    };
    reader.onerror = () => setSubtitleMessage("Could not read this subtitle file.");
    reader.readAsText(file);
  }

  function handlePastedSubtitleText(value: string) {
    if (value.length > 70000) { setSubtitleMessage("စာသား ၇၀,၀၀၀ လုံးထက် မကျော်ရပါ။"); return; }
    const cues = parseSubtitleFile(value);
    if (!cues.length) { setSubtitleMessage("မှန်ကန်သော SRT/VTT အချိန်အမှတ်ပါ စာသားကို ကူးထည့်ပါ။"); return; }
    setSubtitleCues(cues);
    setSourceText(cues.map(cue => cue.text).join("\n"));
    setChatGptTranslationText("");
    setSubtitleMessage(`ကူးထည့်ထားသော မူရင်းစာတန်း ${cues.length} ကြောင်းကို Timing နှင့်အတူ ထည့်သွင်းပြီးပါပြီ။`);
  }

  async function copyScript() {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  }

  function exportSrt() {
    if (subtitleCues.length && subtitleCues.length === lines.length) {
      saveTextFile("recap-subtitles.srt", cuesToSrt(subtitleCues), "text/plain;charset=utf-8");
      return;
    }
    const estimated = lines.map((text, index) => ({ id: index + 1, startMs: index * 5000, endMs: (index + 1) * 5000, text }));
    saveTextFile("recap-subtitles-estimated.srt", cuesToSrt(estimated), "text/plain;charset=utf-8");
  }

  return <div className="cv-page cv-studio">
    <div className="cv-page-heading">
      <span className="cv-kicker"><Clapperboard size={14}/> MOVIE RECAP WORKSPACE</span>
      <h1>Recap Studio</h1>
      <p className="cv-muted">Bring in a video and subtitle source, then prepare your narration and export files.</p><div className="cv-tool-actions"><Link className="cv-button cv-button--secondary cv-studio-timeline-link" to="/studio/timeline"><Film size={15}/> Open AI Recap Timeline Studio</Link><Link className="cv-button cv-button--secondary cv-studio-timeline-link" to="/admin">Manage Movies & Episodes</Link></div>
    </div>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><div><h2>Project setup</h2><p>Project details and source video</p></div></div>
      <label className="cv-field-label" htmlFor="cv-project-name">Project name</label>
      <input id="cv-project-name" className="cv-field" value={project} onChange={e => setProject(e.target.value)} placeholder="Enter project name"/>
      <div className="cv-project-actions"><button className="cv-button cv-button--primary" onClick={saveProject}>Save project</button><span>Saved locally on this device</span></div>
      {projectMessage && <p className="cv-import-message" role="status">{projectMessage}</p>}
      {savedProjects.length > 0 && <div className="cv-saved-projects"><strong>Saved projects ({savedProjects.length})</strong>{savedProjects.map(item => <div className="cv-saved-project" key={item.id}><button onClick={() => openProject(item)}><span>{item.name}</span><small>{new Date(item.updatedAt).toLocaleString()}</small></button><button aria-label={`Delete ${item.name}`} onClick={() => deleteProject(item.id)}><Trash2 size={15}/></button></div>)}</div>}
      <label className="cv-field-label" htmlFor="cv-source-url">Video source URL</label>
      <div className="cv-field-with-icon"><Link2 size={17}/><input id="cv-source-url" value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} placeholder="Paste a direct MP4/WebM URL or video page link"/></div>
      {sourceUrl && <p className="cv-tool-note">{isDirectVideoUrl(sourceUrl) ? "Direct video URL detected. It can be previewed below." : "This looks like a video page link. YouTube/Bilibili page downloading is not enabled yet; use a permitted local video file instead."}</p>}
      <label className="cv-upload-zone">
        <Upload size={22}/><strong>{videoFile?.name || "Choose a video file"}</strong><span>MP4, MOV, M4V, WebM, MKV · maximum 200 MB</span>
        <input type="file" accept="video/mp4,video/quicktime,video/webm,video/*" onChange={e => { setVideoFile(e.target.files?.[0] || null); setVideoDuration(0); }}/>
      </label>
      {videoPreview && <div className="cv-video-import"><video src={videoPreview} controls playsInline preload="metadata" onLoadedMetadata={e => setVideoDuration(e.currentTarget.duration)}/><div><Video size={15}/><span>{videoFile?.name}</span><strong>{formatDuration(videoDuration)}</strong></div></div>}
      {!videoPreview && isDirectVideoUrl(sourceUrl) && <div className="cv-video-import"><video src={sourceUrl} controls playsInline preload="metadata" onError={() => setSubtitleMessage("The direct video URL could not be played. The host may block browser playback.")}/></div>}
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={uploadVideo} disabled={!videoFile || uploading}><Upload size={15}/>{uploading ? "Uploading..." : "Upload video to server"}</button>
        <button className="cv-button cv-button--secondary" onClick={splitUploadedVideo} disabled={!uploadedVideo || splitting || jobStatus === "processing"}><Scissors size={15}/>{splitting ? "Starting..." : "Split with FFmpeg"}</button>
      </div>
      {uploading && <div className="cv-transfer-progress" role="status"><div><span>Uploading video</span><strong>{uploadProgress}%</strong></div><progress max="100" value={uploadProgress}/></div>}
      {uploadedVideo && <p className="cv-tool-note">Server copy ready: {uploadedVideo.filename} · {formatDuration(uploadedVideo.duration)} · {(uploadedVideo.size / (1024 * 1024)).toFixed(1)} MB</p>}
      {backendMessage && <p className="cv-import-message" role="status">{backendMessage}</p>}
      {jobStatus === "processing" && <div className="cv-transfer-progress" role="status"><div><span><span className="cv-spinner"/> FFmpeg processing · {jobCompletedClips}/{jobTotalClips} clips</span><strong>{jobProgress}%</strong></div><progress max="100" value={jobProgress}/></div>}
      {jobClips.length > 0 && <div className="cv-server-clips"><strong>Processed video clips ({jobClips.length})</strong>{jobClips.map(clip => <div className="cv-server-clip" key={clip.filename}><span>Part {clip.index}</span><small>{formatDuration(clip.duration)} · {(clip.size / (1024 * 1024)).toFixed(1)} MB</small><a href={clip.url} download={clip.filename}><Download size={14}/> Download MP4</a></div>)}</div>}
      <p className="cv-tool-note">Source videos, generated clips, Thiha audio, and processing-job status are saved in private Supabase storage. Project drafts remain saved on this device.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>01</span><div><h2>Import original subtitles</h2><p>မူရင်း SRT/VTT ဖိုင်ကို ထည့်ပါ၊ သို့မဟုတ် Video ထဲက ဖတ်ရှင်းသောစာတန်းများကို OCR ဖြင့်၊ ကြားရှင်းသောစကားများကို ASR ဖြင့် ရယူပါ။ မသေချာသောစာသားကို အတည်မပြုဘဲ မထည့်ပါနှင့်။</p></div></div>
      <label className="cv-upload-zone cv-subtitle-upload">
        <Subtitles size={22}/><strong>Choose subtitle file</strong><span>.srt or .vtt · maximum 5 MB</span>
        <input type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" onChange={e => handleSubtitleFile(e.target.files?.[0])}/>
      </label>
      <label className="cv-field-label" htmlFor="cv-subtitle-paste">သို့မဟုတ် SRT/VTT စာသားကို ဒီမှာ ကူးထည့်ပါ (အများဆုံး ၇၀,၀၀၀ လုံး)</label>
      <textarea id="cv-subtitle-paste" className="cv-script-editor" maxLength={70000} rows={7} placeholder="SRT/VTT စာသားကို ဒီမှာ Paste လုပ်ပါ..." value={subtitlePasteText} onChange={e => setSubtitlePasteText(e.target.value)}/>
      <div className="cv-tool-actions"><button className="cv-button cv-button--secondary" type="button" onClick={() => handlePastedSubtitleText(subtitlePasteText)} disabled={!subtitlePasteText.trim()}>Paste လုပ်ထားသော Subtitle ကို ထည့်မည်</button></div>
      {subtitleMessage && <p className="cv-import-message" role="status">{subtitleMessage}</p>}

      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={extractVideoSources} disabled={!uploadedVideo || ocrBusy || asrBusy}><FileText size={15}/><Video size={15}/>{ocrBusy || asrBusy ? "OCR + ASR ပေါင်းစပ်ထုတ်ယူနေသည်..." : "OCR + ASR ကို အလိုအလျောက် ပေါင်းထုတ်မည်"}</button>
      </div>
      {(ocrBusy || asrBusy) && <div className="cv-transfer-progress" role="status">
        {ocrBusy && <div><span>OCR · {ocrStage === "recognizing" ? "စာတန်းဖတ်နေသည်" : ocrStage === "extracting-frames" ? "Frame ထုတ်နေသည်" : "စတင်နေသည်"} · ၀.၅ စက္ကန့်ခြား</span><strong>{ocrProgress}%</strong></div>}
        {ocrBusy && <progress max="100" value={ocrProgress}/>}
        {asrBusy && <div><span>ASR · {asrStage === "transcribing" ? "စကားပြောစာသားထုတ်နေသည်" : asrStage === "extracting-audio" ? "အသံပြင်ဆင်နေသည်" : "စတင်နေသည်"}</span><strong>{asrProgress}%</strong></div>}
        {asrBusy && <progress max="100" value={asrProgress}/>}
      </div>}
      {(ocrMessage || asrMessage) && <p className="cv-import-message" role="status">{ocrMessage} {asrMessage}</p>}
      {ocrResults.length > 0 && <div className="cv-chunk-list">
        <strong>OCR · Video ထဲက မြင်ရတဲ့ စာတန်းများ ({ocrResults.length} ကြောင်း)</strong>
        {ocrResults.map((item, index) => <div className="cv-chunk-row" key={"ocr-" + index}>
          <span>OCR · {formatDuration(item.timestampSeconds)}{item.lastSeenSeconds > item.timestampSeconds ? " – " + formatDuration(item.lastSeenSeconds) : ""}</span>
          <small>{item.text}</small>
          <button className="cv-button cv-button--secondary" type="button" onClick={() => addOcrLine(index)}>ဒီ OCR စာကြောင်းကို Add လုပ်မည်</button>
        </div>)}
      </div>}
      {asrResults.length > 0 && <div className="cv-chunk-list">
        <strong>ASR · မူရင်းအသံမှ ထုတ်ယူထားသော စကားများ ({asrResults.length} ကြောင်း)</strong>
        {asrResults.map((item, index) => <div className="cv-chunk-row" key={"asr-" + index}>
          <span>ASR · {formatDuration(item.startMs / 1000)}{item.endMs > item.startMs ? " – " + formatDuration(item.endMs / 1000) : ""}</span>
          <small>{item.text}</small>
          <button className="cv-button cv-button--secondary" type="button" onClick={() => addAsrLine(index)}>ဒီ ASR စာကြောင်းကို Add လုပ်မည်</button>
        </div>)}
      </div>}
      <p className="cv-tool-note">OCR နဲ့ ASR ရလဒ်တွေကို သီးခြားစာရင်းနှစ်ခုအဖြစ် ပြထားပါတယ်။ Checkbox အမှန်ခြစ်စရာမလိုဘဲ ထည့်ချင်တဲ့ စာကြောင်းရဲ့ Add ခလုတ်ကို နှိပ်ရုံနဲ့ Step 02 ထဲ တစ်ကြောင်းချင်း ထည့်နိုင်ပါတယ်။ ASR စာသားကို မူရင်းအသံနဲ့ တိုက်စစ်ပြီးမှ Add လုပ်ပါ။</p>

      {subtitleCues.length > 0 && <div className="cv-cue-summary"><Clock3 size={15}/><strong>{subtitleCues.length} verified timed cues imported</strong><span>{formatDuration(subtitleCues[subtitleCues.length - 1].endMs / 1000)}</span><button aria-label="Clear imported subtitle timing" onClick={() => { setSubtitleCues([]); setSubtitleMessage("Subtitle timing cleared. The script text remains."); }}><Trash2 size={15}/></button></div>}
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>02</span><div><h2>Prepare your script</h2><p>စစ်ဆေးအတည်ပြုပြီးသော မူရင်းစာသားကို အစဉ်လိုက် ပြင်ဆင်ပါ</p></div></div>
      <label className="cv-field-label" htmlFor="cv-source-text">မူရင်းဇာတ်လမ်းစာသား (တရုတ်စာ / အခြားဘာသာ)</label>
      <textarea id="cv-source-text" className="cv-script-editor" value={sourceText} onChange={e => { setSourceText(e.target.value); setSubtitleCues([]); setChatGptTranslationText(""); setSourceStatusMessage("မူရင်းစာသား ပြောင်းလဲထားသောကြောင့် ယခင် Subtitle Timing နှင့် JSON ကို ရှင်းလင်းထားပါတယ်။"); }} placeholder="Step 01 မှ ရရှိသော မူရင်းစာသားကို ဒီနေရာမှာ စစ်ဆေးပြင်ဆင်ပါ..." />
      <label className="cv-field-label" htmlFor="cv-script-style">ChatGPT ဘာသာပြန်မည့် Script Style</label>
      <select id="cv-script-style" className="cv-script-editor" value={scriptStyle} onChange={e => setScriptStyle(e.target.value as ScriptStyleKey)}>
        {Object.entries(SCRIPT_STYLES).map(([key, style]) => <option key={key} value={key}>{style.label}</option>)}
      </select>
      <p className="cv-tool-note">ရွေးချယ်ထားသော Style ကို ChatGPT အတွက် Copy လုပ်မည့် Prompt ထဲသို့ ထည့်ပေးမည်။ Step 03 မှ JSON ထည့်သွင်းမှုနှင့် မူရင်းစာသားကို မပြောင်းပါ။</p>
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={copyOriginalForChatGPT} disabled={!sourceText.trim()}><Copy size={15}/> ChatGPT အတွက် မူရင်း Script Copy</button>
      </div>
      {sourceStatusMessage && <p className="cv-import-message" role="status">{sourceStatusMessage}</p>}
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>03</span><div><h2>ChatGPT မှ ပြန်ရလာသော Storytelling Script</h2><p>Step 02 မှ မူရင်းစာသားကို ChatGPT သို့ပို့ပြီး ပြန်ရလာသော Storytelling စာသားကို ဒီနေရာတွင် ထည့်ပါ</p></div></div>
      <label className="cv-field-label" htmlFor="cv-chatgpt-translation">ChatGPT Storytelling Script</label>
      <textarea id="cv-chatgpt-translation" className="cv-script-editor" value={chatGptTranslationText} onChange={e => setChatGptTranslationText(e.target.value)} placeholder="[CHECK 8C81] OK ... [END]" />
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={importChatGPTTranslation} disabled={!sourceText.trim() || !chatGptTranslationText.trim()}>Storytelling Script ကို အတည်ပြုပြီး ထည့်မည်</button>
      </div>
      {chatGptImportMessage && <p className="cv-import-message" role="status">{chatGptImportMessage}</p>}
      <p className="cv-tool-note">Step 02 မှ Copy လုပ်ထားသော မူရင်းစာကြောင်းအရေအတွက်နှင့် ID အားလုံး ကိုက်ညီမှသာ Step 04 သို့ ထည့်သွင်းမည်။ ID ပျောက်ခြင်း၊ ထပ်ခြင်း၊ စာသားလွတ်ခြင်း သို့မဟုတ် မြန်မာစာမဟုတ်ခြင်းရှိပါက မူရင်းစာသားနှင့် လက်ရှိ Script ကို မပြောင်းပါ။ မူရင်း Subtitle Timing အရေအတွက်လည်း ကိုက်ညီပါက ဘာသာပြန်စာသားနှင့် အလိုအလျောက် ချိတ်ဆက်ထိန်းသိမ်းမည်။</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>04</span><div><h2>မြန်မာဇာတ်ကြောင်း / Thiha အသံထုတ်မည့်စာသား</h2><p>Step 03 မှ အောင်မြင်စွာ အတည်ပြုထားသော မြန်မာဘာသာပြန်စာသား</p></div></div>
      <textarea id="cv-burmese-script" className="cv-script-editor" value={script} onChange={e => { setScript(e.target.value); setSubtitleCues([]); }} onPaste={handleFormattedScriptPaste} placeholder="Step 03 မှ အတည်ပြုထားသော မြန်မာဇာတ်ကြောင်း သို့မဟုတ် ChatGPT Storytelling Script အပြည့်အစုံကို ဒီနေရာမှာ Paste လုပ်ပါ..."/>
      <div className="cv-studio-meta"><span>{lines.length} script lines {subtitleCues.length ? "· original timing preserved" : ""}</span><button className="cv-outline-button" onClick={copyScript}><Copy size={14}/>{copied ? "Copied" : "Copy script"}</button></div>
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={saveProject} disabled={!script.trim()}><FileText size={15}/> ဘာသာပြန် Script သိမ်းမည်</button>
      </div>
      {projectMessage && <p className="cv-import-message" role="status">{projectMessage}</p>}
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={() => saveTextFile("recap-script.txt", script, "text/plain;charset=utf-8")} disabled={!script.trim()}><FileText size={15}/> Export TXT</button>
        <button className="cv-button cv-button--primary" onClick={exportSrt} disabled={!script.trim()}><Download size={15}/> Export SRT</button>
      </div>
      <p className="cv-tool-note">{subtitleCues.length ? "SRT export keeps imported subtitle timestamps." : "No original subtitle timing is available. SRT export uses estimated 5-second intervals; adjust before publishing."}</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>05</span><div><h2>Split planning</h2><p>Organize script lines into recap-sized chunks</p></div></div>
      <label className="cv-field-label" htmlFor="cv-split">Target chunk length</label>
      <select id="cv-split" className="cv-field" value={splitMinutes} onChange={e => setSplitMinutes(e.target.value)}>
        <option value="1">1 minute</option><option value="2">2 minutes</option><option value="3">3 minutes</option><option value="4">4 minutes</option><option value="5">5 minutes</option><option value="6">6 minutes</option><option value="7">7 minutes</option><option value="8">8 minutes</option><option value="9">9 minutes</option><option value="10">10 minutes</option>
      </select>
      <div className="cv-chunk-summary"><Scissors size={17}/><strong>{chunks.length}</strong><span>script chunks · approximately {splitMinutes} minute target each</span></div>
      {chunks.length > 0 && <div className="cv-chunk-list">{chunks.map((chunk, index) => <div className="cv-chunk-row" key={index}><span>CHUNK {index + 1}</span><strong>{chunk.length} lines</strong><small>{chunk[0].slice(0, 72)}</small><button className="cv-chunk-export" onClick={() => saveTextFile(`${project.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-chunk-${index + 1}.txt`, chunk.join("\n"), "text/plain;charset=utf-8")} aria-label={`Export chunk ${index + 1}`}><Download size={14}/></button></div>)}</div>}
      <p className="cv-tool-note">Script chunks are planning only. Use the FFmpeg button in Project setup to physically split the uploaded video into real MP4 files.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>06</span><div><h2>Burmese voice narration</h2><p>Choose Thiha, Giusepp, or an ElevenLabs Free Burmese voice</p></div></div>
      <label className="cv-field-label" htmlFor="cv-tts-voice-select">Narration voice</label>
      <select id="cv-tts-voice-select" className="cv-field" value={ttsVoice} onChange={event => { setTtsVoice(event.target.value); if (event.target.value === "gemini:charon") setTtsTone("neutral"); }}>
        <option value="my-MM-ThihaNeural">Thiha · my-MM-ThihaNeural (Default)</option>
        <option value="my-MM-NilarNeural">Nilar · my-MM-NilarNeural</option>
        <option value="it-IT-GiuseppeMultilingualNeural">Giusepp · it-IT-GiuseppeMultilingualNeural</option>
        <optgroup label="Google Gemini TTS"><option value="gemini:charon">Charon · Gemini Burmese Narration</option></optgroup>
        <optgroup label="ElevenLabs · Eleven v4"><option value="elevenlabs:IKne3meq5aSn9XLyUdCD">My Voice 1</option><option value="elevenlabs:iP95p4xoKVk53GoZ742B">My Voice 2</option><option value="elevenlabs:custom">Custom Voice ID</option></optgroup>
      </select>
      <label className="cv-field-label" htmlFor="cv-speaker-voice-map">Speaker Voice Mapping · ဇာတ်ကောင်အလိုက် အသံသတ်မှတ်ရန်</label>
      <textarea id="cv-speaker-voice-map" className="cv-field" rows={3} value={speakerVoiceText} onChange={event => setSpeakerVoiceText(event.target.value)} placeholder={"ကျော် = Thiha\\nမေ = Nilar"} disabled={ttsGenerating} />
      <p className="cv-tool-note">Mapping ထည့်ထားပါက Script ထဲတွင် ဇာတ်ကောင်နာမည်: စာသား ပုံစံဖြင့် စာကြောင်းတိုင်းရေးပါ။ အသံတစ်ကြောင်းချင်း Thiha/Nilar အလိုအလျောက် ပြောင်းပြီး MP3 တစ်ဖိုင်တည်း ပေါင်းပေးမည်။ Mapping မထည့်ပါက ရွေးထားသော အသံတစ်မျိုးတည်းကိုသာ သုံးမည်။</p>
      <label className="cv-field-label" htmlFor="cv-tts-tone-select">Voice Tone · အသံအမူအရာ</label>
      <select id="cv-tts-tone-select" className="cv-field" value={ttsTone} onChange={event => setTtsTone(event.target.value)}>
        <option value="neutral">Neutral · သာမန်တည်ငြိမ်သောအသံ</option>
        <option value="happy">Happy · ပျော်ရွှင်သောအသံ</option>
        <option value="sad">Sad · ဝမ်းနည်းသောအသံ</option>
        <option value="angry">Angry · ဒေါသထွက်သောအသံ</option>
        <option value="fearful">Fearful · ကြောက်ရွံ့သောအသံ</option>
        <option value="excited">Excited · စိတ်လှုပ်ရှားတက်ကြွသောအသံ</option>
        <option value="surprised">Surprised · အံ့အားသင့်သောအသံ</option>
        <option value="serious">Serious · အလေးအနက်ထားသောအသံ</option>
        <option value="deep">Deep · အသံနက်နက်ဖြင့်ပြောခြင်း</option>
        <option value="calm">Calm · အေးဆေးတည်ငြိမ်သောအသံ</option>
        <option value="whispering">Whispering · တိုးတိုးလေးတီးတိုးပြောသောအသံ</option>
        <option value="crying">Crying · ငိုသံပါသောအသံ</option>
        <option value="suspenseful">Suspenseful · ရင်တထိတ်ထိတ်ဖြစ်စေသောအသံ</option>
        <option value="mysterious">Mysterious · လျှို့ဝှက်ဆန်းကြယ်သောအသံ</option>
        <option value="confident">Confident · ယုံကြည်မှုအပြည့်ရှိသောအသံ</option>
        <option value="sarcastic">Sarcastic · သရော်လှောင်ပြောင်သောအသံ</option>
        <option value="romantic">Romantic · ချစ်ခင်နူးညံ့သောအသံ</option>
        <option value="disgusted">Disgusted · ရွံရှာမုန်းတီးသောအသံ</option>
        <option value="urgent">Urgent · အရေးတကြီးပြောသောအသံ</option>
        <option value="dramatic">Dramatic · ခံစားချက်ပြင်းပြင်းဖြင့် သရုပ်ဖော်ပြောသောအသံ</option>
      </select>
      <div className="cv-tool-note">
        <strong>ဇာတ်ကားအမျိုးအစားအလိုက် အကြံပြု Voice Tone တွဲစပ်မှုများ</strong>
        <ul>
          <li>အက်ရှင် / တိုက်ခိုက်ရေး — Angry + Deep + Urgent</li>
          <li>လက်စားချေ — Angry + Serious + Deep</li>
          <li>အချစ်ဇာတ်လမ်း — Romantic + Calm + Sad</li>
          <li>ဝမ်းနည်းဖွယ် / မိသားစုဒရာမာ — Sad + Crying + Deep</li>
          <li>သရဲ / ထိတ်လန့် — Fearful + Whispering + Suspenseful</li>
          <li>သည်းထိတ်ရင်ဖို — Suspenseful + Mysterious + Urgent</li>
          <li>တရုတ်ရှေးဟောင်းသိုင်း — Deep + Serious + Dramatic</li>
          <li>နတ်ဘုရား / ကျင့်ကြံရေး — Deep + Mysterious + Dramatic</li>
          <li>စနစ် / အဆင့်တက် / ပြန်လည်မွေးဖွား — Confident + Excited + Deep</li>
          <li>ဟာသ — Happy + Surprised + Sarcastic</li>
          <li>စုံထောက် / လျှို့ဝှက်မှု — Mysterious + Serious + Calm</li>
          <li>စစ်ပွဲ / ရှင်သန်ရေး — Serious + Urgent + Angry</li>
          <li>3D Animation — Happy + Excited + Dramatic</li>
          <li>လူဆိုး / အာဏာရှင်ဇာတ်ကောင် — Deep + Angry + Sarcastic</li>
        </ul>
        <p>ဤတွဲစပ်မှုများသည် အကြံပြုချက်သာဖြစ်သည်။ လက်ရှိ Voice Tone dropdown မှာ တစ်ကြိမ်လျှင် Tone တစ်မျိုးသာ ရွေးနိုင်သေးသည်။</p>
      </div>
      <p className="cv-tool-note">{ttsVoice === "gemini:charon" ? "Gemini Charon တွင် ရွေးထားသော Tone ကို speech style metadata အဖြစ် ပို့ပြီး မူရင်း Script စာသားကို မပြောင်းဘဲ အသံပုံစံကိုသာ ညွှန်ကြားသည်။ Deep သည် အသံကို အနည်းငယ် ပိုပြည့်ဝ/နိမ့်သလို ပြောရန် ညွှန်ကြားချက်သာဖြစ်ပြီး Charon ၏ မူလအသံအရည်အသွေးကို အစားထိုးမည်မဟုတ်ပါ။" : ttsVoice.startsWith("elevenlabs:") ? "Tone ၂၀ မျိုးကို ElevenLabs My Voice 1, My Voice 2 နှင့် Custom Voice ID တွင် အသုံးပြုနိုင်သည်။" : "Thiha / Giusepp Edge TTS တွင် Voice Tone ပြောင်းလဲမှု မထောက်ပံ့ပါ။"}</p>
      <div className="cv-tts-voice"><strong>{ttsVoice === "gemini:charon" ? "Google Gemini · Charon" : ttsVoice.startsWith("elevenlabs:") ? "ElevenLabs · Eleven v4" : ttsVoice}</strong><span>{ttsVoice === "gemini:charon" ? "Charon · Gemini 3.8 Flash TTS · Burmese" : ttsVoice === "my-MM-ThihaNeural" ? "Thiha · Myanmar Burmese" : ttsVoice === "my-MM-NilarNeural" ? "Nilar · Myanmar Burmese" : ttsVoice === "it-IT-GiuseppeMultilingualNeural" ? "Giusepp · Multilingual Neural" : "ElevenLabs · Eleven v4 · Burmese"}</span></div>
      {ttsVoice === "gemini:charon" && <p className="cv-tool-note">Gemini Charon သည် မြန်မာစာကို အပိုင်းခွဲပြီး အသံထုတ်ကာ MP3 တစ်ဖိုင်တည်း ပေါင်းပေးမည်။ Tone dropdown မှ ရွေးချယ်ထားသော အသံအမူအရာကို Gemini TTS သို့ တိုက်ရိုက်ညွှန်ကြားမည်။</p>}
      {ttsVoice === "elevenlabs:custom" && <><label className="cv-field-label" htmlFor="cv-elevenlabs-voice-id">ElevenLabs Voice ID</label><input id="cv-elevenlabs-voice-id" className="cv-field" value={elevenLabsVoiceId} onChange={event => setElevenLabsVoiceId(event.target.value)} placeholder="Paste your ElevenLabs Voice ID" autoComplete="off" /><p className="cv-tool-note">Voice စာရင်း API မလိုဘဲ Voice ID ကို တိုက်ရိုက်သုံးပါတယ်။ Voice ID ကို ElevenLabs ထဲက ကိုယ်သုံးမယ့် Voice ရဲ့ Details မှာ ရယူပါ။</p></>}
      <p className="cv-tool-note">စာသားရှည်လျားပါက စနစ်က အလိုအလျောက် အပိုင်းခွဲပြီး အသံထုတ်ကာ MP3 တစ်ဖိုင်တည်း ပြန်ဆက်ပေးပါမည်။</p>
      <div className="cv-tts-adjustments">
        <label className="cv-tts-adjustment" htmlFor="cv-tts-speed">
          <span><strong>Voice Speed · အသံအမြန်နှုန်း</strong><b>{ttsSpeed.toFixed(2)}×</b></span>
          <input id="cv-tts-speed" type="range" min="0.75" max="1.25" step="0.05" value={ttsSpeed} onChange={event => setTtsSpeed(Number(event.target.value))} disabled={ttsGenerating}/>
          <small>0.75× နှေး · 1.00× ပုံမှန် · 1.25× မြန်</small>
        </label>
        <label className="cv-tts-adjustment" htmlFor="cv-tts-volume">
          <span><strong>Voice Volume · အသံအတိုးအကျယ်</strong><b>{Math.round(ttsVolume * 100)}%</b></span>
          <input id="cv-tts-volume" type="range" min="0.5" max="1.5" step="0.05" value={ttsVolume} onChange={event => setTtsVolume(Number(event.target.value))} disabled={ttsGenerating}/>
          <small>50% တိုးနည်း · 100% ပုံမှန် · 150% ပိုကျယ်</small>
        </label>
      </div>

      <div className="cv-tool-actions">
        <a className="cv-button cv-button--secondary" href="https://crikk.com/generate-audio" target="_blank" rel="noreferrer">Crikk Free မှာ အသံထုတ်ရန်</a>
      </div>
      <label className="cv-upload-zone cv-subtitle-upload">
        <Upload size={20}/><strong>Crikk မှ Download လုပ်ထားသော MP3 ကို ထည့်ရန်</strong><span>MP3, WAV, M4A, OGG, AAC · Free web workflow</span>
        <input type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac" onChange={event => importCrikkAudio(event.target.files?.[0])}/>
      </label>
      <p className="cv-tool-note">ElevenLabs Free မှာ တစ်လ ၁၀,၀၀၀ Credits ရရှိပါတယ်။ API အသုံးပြုရန် Free account ဖွင့်ပြီး API Key ကို Railway Variables ထဲမှာ ELEVENLABS_API_KEY အမည်နဲ့ ကိုယ်တိုင်ထည့်ပါ။ API Key ကို ဒီစာမျက်နှာထဲ မထည့်ပါနှင့်။</p>
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={generateThihaTts} disabled={!script.trim() || ttsGenerating}><Video size={15}/>{ttsGenerating ? "Generating audio..." : `Generate ${ttsVoice === "gemini:charon" ? "Gemini Charon" : ttsVoice === "my-MM-ThihaNeural" ? "Thiha" : ttsVoice === "my-MM-NilarNeural" ? "Nilar" : ttsVoice === "it-IT-GiuseppeMultilingualNeural" ? "Giusepp" : "ElevenLabs"} voice`}</button>
        {ttsUrl && <a className="cv-button cv-button--secondary cv-tts-download" href={ttsUrl} download={ttsImportedFileName || (ttsVoice === "gemini:charon" ? "gemini-charon-narration.mp3" : ttsVoice === "my-MM-ThihaNeural" ? "thiha-narration.mp3" : ttsVoice === "my-MM-NilarNeural" ? "nilar-narration.mp3" : "giusepp-narration.mp3")}><Download size={15}/> Download MP3</a>}
      </div>
      {ttsGenerating && <div className="cv-transfer-progress cv-tts-progress" role="status" aria-live="polite">
        <div><span><span className="cv-spinner"/> အသံထုတ်လုပ်နေပါတယ် · {ttsStage === "joining" ? "အသံဖိုင်များ ပေါင်းစည်းနေသည်" : ttsStage === "adjusting" ? "Speed / Volume ချိန်ညှိနေသည်" : ttsStage === "saving" ? "အသံဖိုင် သိမ်းဆည်းနေသည်" : "စာသားမှ အသံပြောင်းနေသည်"}</span><strong>{ttsProgress}%</strong></div>
        <progress max="100" value={ttsProgress}/>
        <small>{ttsProgress}% ပြီးစီး</small>
      </div>}
      {ttsUrl && <audio className="cv-tts-player" controls preload="none" src={ttsUrl}>Your browser does not support audio playback.</audio>}
      {ttsMessage && <p className="cv-import-message" role="status">{ttsMessage}</p>}
    </section>

    <section className="cv-studio-next"><Film size={22}/><div><strong>Continue editing</strong><p>Use free AI translation in the script editor, then review the Burmese narration before generating Thiha voice audio, speech-aligned Burmese subtitles, and a final MP4.</p><Link className="cv-button cv-button--secondary" to="/studio/timeline" onClick={() => { try { localStorage.setItem("cinema-vault-storytelling-handoff-v1", JSON.stringify({ narration: script.trim(), savedAt: Date.now() })); } catch { setProjectMessage("Timeline Studio သို့ Storytelling စာသား မပို့နိုင်ပါ။ Browser Storage ကို စစ်ပါ။"); } }}>Open AI Recap Timeline Studio</Link></div></section>
    <Link className="cv-back" to="/">← Back to Cinema Vault</Link>
  </div>;
}