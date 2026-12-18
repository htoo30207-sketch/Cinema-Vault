import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Clapperboard, FileText, Film, Download, Link2, Upload, Scissors, Copy, Video, Subtitles, Clock3, Trash2 } from "lucide-react";
import { cuesToSrt, parseSubtitleFile, type SubtitleCue } from "../../utils/subtitleParser";

const STORAGE_KEY = "cinema-vault-studio-draft-v1";
const PROJECTS_KEY = "cinema-vault-studio-projects-v1";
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
  const [splitMinutes, setSplitMinutes] = useState("3");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleMessage, setSubtitleMessage] = useState("");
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
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationProgress, setTranslationProgress] = useState(0);
  const [translationMessage, setTranslationMessage] = useState("");
  const [chatGptTranslationText, setChatGptTranslationText] = useState("");
  const [chatGptImportMessage, setChatGptImportMessage] = useState("");
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [ttsUrl, setTtsUrl] = useState("");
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
  const [asrSelectedIndices, setAsrSelectedIndices] = useState<number[]>([]);
  const [asrMessage, setAsrMessage] = useState("");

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
          setAsrSelectedIndices([]);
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
    return result;
  }, [lines, splitMinutes]);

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


  async function extractVideoOcr() {
    if (!uploadedVideo) { setOcrMessage("Upload a video to the server first."); return; }
    setOcrBusy(true); setOcrProgress(0); setOcrStage("queued"); setOcrMessage(""); setOcrResults([]);
    try {
      const response = await fetch(`/api/videos/${uploadedVideo.id}/ocr`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intervalSeconds: 1 }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Subtitle OCR failed.");
      setOcrJobId(data.job.id); setOcrMessage("OCR started. Live progress is shown below.");
    } catch (error) {
      setOcrMessage(error instanceof Error ? error.message : "Could not extract subtitles from this video.");
      setOcrBusy(false);
    }
  }

  function addOcrTextToScript() {
    const extracted = ocrResults.map(item => item.text).join("\n");
    if (!extracted) return;
    setScript(current => [current.trim(), extracted].filter(Boolean).join("\n"));
    setSubtitleCues([]);
    setOcrMessage("Selected clear OCR text was added to the script. Please proofread it against the video.");
  }

  function addOcrTextToOriginalSource() {
    addVerifiedOriginalLinesToSource(ocrResults.map(item => item.text));
    setOcrMessage("ရှင်းလင်းပြီးသား OCR မူရင်းစာသားကို Step 03 သို့ ထည့်ပြီးပါပြီ။");
  }


  async function transcribeVideoAudio() {
    if (!uploadedVideo) { setAsrMessage("Upload a video to the server first."); return; }
    setAsrBusy(true); setAsrProgress(0); setAsrStage("queued"); setAsrMessage("Starting server-side ASR..."); setAsrResults([]);
    try {
      const response = await fetch(`/api/videos/${uploadedVideo.id}/asr`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not start speech transcription.");
      setAsrJobId(data.job.id);
      setAsrMessage("ASR is processing on the server. Results will appear here automatically.");
    } catch (error) {
      setAsrMessage(error instanceof Error ? error.message : "Could not start speech transcription.");
      setAsrBusy(false);
    }
  }

  function addAsrTextToScript() {
    const extracted = asrResults.filter((_, index) => asrSelectedIndices.includes(index)).map(item => item.text).join("\n");
    if (!extracted) { setAsrMessage("မူရင်းအသံနဲ့ တိုက်စစ်ပြီး မှန်ကန်ကြောင်း အတည်ပြုထားတဲ့ စာကြောင်းတွေကို အရင်ရွေးပါ။"); return; }
    setScript(current => [current.trim(), extracted].filter(Boolean).join("\n"));
    setSubtitleCues([]);
    setAsrSelectedIndices([]);
    setAsrMessage("အသုံးပြုသူကိုယ်တိုင် အတည်ပြုရွေးချယ်ထားတဲ့ ASR စာကြောင်းများကိုသာ Script ထဲ ထည့်ပြီးပါပြီ။");
  }

  function addAsrTextToOriginalSource() {
    const selected = asrResults.filter((_, index) => asrSelectedIndices.includes(index)).map(item => item.text);
    if (!selected.length) { setAsrMessage("မူရင်းအသံနဲ့ တိုက်စစ်ပြီး မှန်ကန်ကြောင်း အတည်ပြုထားတဲ့ စာကြောင်းတွေကို အရင်ရွေးပါ။"); return; }
    addVerifiedOriginalLinesToSource(selected);
    setAsrSelectedIndices([]);
    setAsrMessage("အတည်ပြုထားတဲ့ ASR မူရင်းစာသားကို Step 03 သို့ ထည့်ပြီးပါပြီ။");
  }

  function getOriginalLines() {
    return sourceText.split(/\r\n|\n|\r/).filter(line => line.trim().length > 0);
  }

  function addVerifiedOriginalLinesToSource(linesToAdd: string[]) {
    const clean = linesToAdd.map(line => line.trim()).filter(Boolean);
    if (!clean.length) return;
    setSourceText(current => {
      const existing = current.split(/\r\n|\n|\r/).filter(line => line.trim().length > 0);
      const combined = [...existing, ...clean];
      return combined.join("\n");
    });
    setChatGptTranslationText("");
    setChatGptImportMessage(`မူရင်းစာသား ${clean.length} ကြောင်းကို Step 03 ထဲ ထည့်ပြီးပါပြီ။ ChatGPT အတွက် Copy လုပ်နိုင်ပါပြီ။`);
  }

  async function copyOriginalForChatGPT() {
    const originalLines = getOriginalLines();
    if (!originalLines.length) {
      setChatGptImportMessage("ဘာသာပြန်ရန် မူရင်းစာကြောင်း မရှိသေးပါ။ Step 02 မှ အတည်ပြုထားသော OCR/ASR စာသားကို အရင်ထည့်ပါ။");
      return;
    }
    const payload = {
      translations: originalLines.map((source, index) => ({ id: index + 1, source })),
      instruction: 'Translate every source line into natural spoken Myanmar Burmese. Return ONLY valid JSON in this exact shape: {"translations":[{"id":1,"text":"မြန်မာဘာသာပြန်စာသား"}]}. Keep every ID exactly once. Do not omit, merge, split, reorder, summarize, or invent lines. One Burmese sentence per ID.'
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setChatGptImportMessage(`မူရင်းစာကြောင်း ${originalLines.length} ကြောင်းကို ID 1 မှ ${originalLines.length} အထိ Copy လုပ်ပြီးပါပြီ။ ပြန်ရလာသော JSON ကို အောက်တွင် Paste လုပ်ပါ။`);
    } catch {
      setChatGptImportMessage("Clipboard ခွင့်ပြုချက်မရပါ။ မူရင်းစာသားကို ရွေးပြီး Copy လုပ်ပါ။");
    }
  }

  function importChatGPTTranslation() {
    const originalLines = getOriginalLines();
    if (!originalLines.length) {
      setChatGptImportMessage("မူရင်း Script ကို အရင်ထည့်ပါ။");
      return;
    }
    try {
      const raw = chatGptTranslationText.trim()
        .replace(/^\x60{3}(?:json)?\s*/i, "")
        .replace(/\s*\x60{3}$/, "");
      const parsed = JSON.parse(raw);
      const translations = parsed?.translations;
      if (!Array.isArray(translations)) throw new Error('JSON ထဲမှာ "translations" စာရင်း မတွေ့ပါ။');
      const expected = originalLines.length;
      if (translations.length !== expected) {
        throw new Error(`မူရင်း ${expected} ကြောင်းရှိပေမဲ့ ဘာသာပြန် ${translations.length} ကြောင်းသာ ရရှိပါတယ်။ ပျောက်နေသောစာကြောင်းကို ဖြည့်ပြီး ပြန်ထည့်ပါ။`);
      }

      const byId = new Map<number, string>();
      for (const item of translations) {
        if (!item || typeof item !== "object" || !Number.isInteger(Number(item.id))) {
          throw new Error("ဘာသာပြန်တစ်ကြောင်းမှာ ID မမှန်ပါ။ မူရင်း ID နံပါတ်ကို မပြောင်းပါနဲ့။");
        }
        const id = Number(item.id);
        if (id < 1 || id > expected) throw new Error(`မူရင်းမှာ မရှိတဲ့ ID ${id} ပါနေပါတယ်။`);
        if (byId.has(id)) throw new Error(`ID ${id} ထပ်နေပါတယ်။ ID တစ်ခုကို တစ်ကြိမ်သာ ထည့်ပါ။`);
        if (typeof item.text !== "string" || !item.text.trim()) throw new Error(`ID ${id} ဘာသာပြန်စာသား လွတ်နေပါတယ်။`);
        const value = item.text.trim();
        if (/\r|\n/.test(value)) throw new Error(`ID ${id} မှာ စာကြောင်းအများကြီး ပါနေပါတယ်။ ID တစ်ခုလျှင် တစ်ကြောင်းသာ ထည့်ပါ။`);
        if (!/[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/.test(value) || /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/.test(value)) {
          throw new Error(`ID ${id} မှာ မြန်မာဘာသာပြန်စာသား မပြည့်စုံပါ။`);
        }
        byId.set(id, value);
      }
      const missing = Array.from({ length: expected }, (_, index) => index + 1).filter(id => !byId.has(id));
      if (missing.length) throw new Error(`ပျောက်နေသော ID များ: ${missing.join(", ")}။ မူရင်း Script ကို မပြောင်းထားပါ။`);

      const output = Array.from({ length: expected }, (_, index) => byId.get(index + 1)!);
      setScript(output.join("\n"));
      setSubtitleCues([]);
      setChatGptImportMessage(`အောင်မြင်ပါပြီ။ ID 1 မှ ${expected} အထိ စာကြောင်းအားလုံး ပြန်ထည့်ပြီးပါပြီ။ မူရင်းစာသားကို မပြောင်းထားပါ။`);
    } catch (error) {
      setChatGptImportMessage(error instanceof Error ? error.message : "JSON ကို ဖတ်မရပါ။ မူရင်း Script ကို မပြောင်းထားပါ။");
    }
  }

  async function translateSourceText() {
    if (!sourceText.trim()) { setTranslationMessage("ဘာသာပြန်မည့် မူရင်းစာသားကို အရင်ထည့်ပါ။"); return; }
    setTranslationBusy(true);
    setTranslationProgress(3);
    setTranslationMessage("");
    // Free translation providers do not expose token-level progress here, so show estimated progress while waiting.
    const progressTimer = window.setInterval(() => {
      setTranslationProgress(current => current >= 92 ? 92 : Math.min(92, current + Math.max(1, Math.ceil((92 - current) * 0.08))));
    }, 700);
    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: sourceText.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "အခမဲ့ AI ဘာသာပြန်မှု မအောင်မြင်ပါ။");
      if (typeof data.translatedText !== "string" || !data.translatedText.trim()) throw new Error("ဘာသာပြန်စာသား မရရှိပါ။");
      const translatedLines = data.translatedText.trim().split(/\r?\n/).filter((line: string) => line.trim());
      const expectedCount = Number(data.sourceLineCount);
      const translatedCount = Number(data.translatedLineCount);
      if (!Number.isInteger(expectedCount) || !Number.isInteger(translatedCount) ||
          expectedCount !== translatedCount || translatedLines.length !== expectedCount) {
        throw new Error("မူရင်းစာကြောင်းအားလုံး ဘာသာပြန်မပြီးသေးပါ။ မူရင်း Script ကို မပြောင်းထားပါ။ ပြန်စမ်းပါ။");
      }
      setScript(data.translatedText.trim());
      setSubtitleCues([]);
      setTranslationProgress(100);
      setTranslationMessage(`အခမဲ့ AI ဘာသာပြန်ပြီးပါပြီ။ မူရင်း ${expectedCount} ကြောင်းလုံးကို တစ်ကြောင်းချင်း ပြန်ဆိုပြီးပါပြီ။ မူရင်းအသံနဲ့ ပြန်တိုက်စစ်ပြီးမှ Thiha အသံထုတ်ပါ။`);
    } catch (error) {
      setTranslationProgress(0);
      setTranslationMessage(error instanceof Error ? error.message : "အခမဲ့ AI ဘာသာပြန်မှု မအောင်မြင်ပါ။");
    } finally {
      window.clearInterval(progressTimer);
      setTranslationBusy(false);
    }
  }

  async function generateThihaTts() {
    if (!script.trim()) { setTtsMessage("Enter narration text before generating audio."); return; }
    if (script.trim().length > 5000) { setTtsMessage("This script is over 5,000 characters. Split it into smaller chunks first."); return; }
    setTtsGenerating(true); setTtsMessage(""); setTtsUrl("");
    try {
      const response = await fetch("/api/tts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: script.trim() })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Thiha TTS generation failed.");
      setTtsUrl(data.audio.url);
      setTtsMessage("Thiha voice audio generated successfully.");
    } catch (error) {
      setTtsMessage(error instanceof Error ? error.message : "Could not generate Thiha audio. Check the server.");
    } finally { setTtsGenerating(false); }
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
      setScript(cues.map(cue => cue.text).join("\n"));
      setSubtitleMessage(`Imported ${cues.length} timed subtitle lines. Original cue timing is preserved for SRT export.`);
    };
    reader.onerror = () => setSubtitleMessage("Could not read this subtitle file.");
    reader.readAsText(file);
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
      <p className="cv-muted">Bring in a video and subtitle source, then prepare your narration and export files.</p><div className="cv-tool-actions"><Link className="cv-button cv-button--secondary cv-studio-timeline-link" to="/studio/timeline"><Film size={15}/> Open Timeline Editor</Link><Link className="cv-button cv-button--secondary cv-studio-timeline-link" to="/admin">Manage Movies & Episodes</Link></div>
    </div>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>01</span><div><h2>Start a project</h2><p>Project details and source video</p></div></div>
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
      <div className="cv-studio-step"><span>02</span><div><h2>Import original subtitles</h2><p>Read timed subtitle text from an SRT or WebVTT file</p></div></div>
      <label className="cv-upload-zone cv-subtitle-upload">
        <Subtitles size={22}/><strong>Choose subtitle file</strong><span>.srt or .vtt · maximum 5 MB</span>
        <input type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" onChange={e => handleSubtitleFile(e.target.files?.[0])}/>
      </label>
      {subtitleMessage && <p className="cv-import-message" role="status">{subtitleMessage}</p>}

      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={extractVideoOcr} disabled={!uploadedVideo || ocrBusy || asrBusy}><FileText size={15}/>{ocrBusy ? "Reading video subtitles..." : "Extract clear subtitles from video"}</button>
        {ocrResults.length > 0 && <button className="cv-button cv-button--primary" onClick={addOcrTextToScript}>Add OCR text to narration</button>}
        {ocrResults.length > 0 && <button className="cv-button cv-button--secondary" onClick={addOcrTextToOriginalSource}>Add OCR original text to Step 03</button>}
      </div>
      {ocrBusy && <div className="cv-transfer-progress" role="status"><div><span>OCR · {ocrStage === "recognizing" ? "Reading subtitle frames" : ocrStage === "extracting-frames" ? "Extracting video frames" : "Starting OCR"}</span><strong>{ocrProgress}%</strong></div><progress max="100" value={ocrProgress}/></div>}
      {ocrMessage && <p className="cv-import-message" role="status">{ocrMessage}</p>}
      {ocrResults.length > 0 && <div className="cv-chunk-list"><strong>OCR review · {ocrResults.length} clear lines</strong>{ocrResults.map((item, index) => <div className="cv-chunk-row" key={index}><span>{formatDuration(item.timestampSeconds)}</span><strong>{item.confidence == null || !Number.isFinite(item.confidence) ? "Unscored · manual review" : `${item.confidence}% confidence`}</strong><small>{item.text}</small></div>)}</div>}


      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={transcribeVideoAudio} disabled={!uploadedVideo || asrBusy || ocrBusy}><Video size={15}/>{asrBusy ? "Listening and transcribing..." : "Transcribe clear speech (ASR)"}</button>
        {asrResults.length > 0 && <button className="cv-button cv-button--primary" onClick={addAsrTextToScript} disabled={asrSelectedIndices.length === 0}>Add verified lines to narration ({asrSelectedIndices.length})</button>}
        {asrResults.length > 0 && <button className="cv-button cv-button--secondary" onClick={addAsrTextToOriginalSource} disabled={asrSelectedIndices.length === 0}>Add verified original lines to Step 03 ({asrSelectedIndices.length})</button>}
      </div>
      {asrBusy && <div className="cv-transfer-progress" role="status"><div><span>ASR · {asrStage === "transcribing" ? "Speech transcription" : asrStage === "validating" ? "Checking speech and timestamps" : asrStage === "extracting-audio" ? "Preparing audio" : "Starting ASR"}</span><strong>{asrProgress}%</strong></div><progress max="100" value={asrProgress}/></div>}
      {asrMessage && <p className="cv-import-message" role="status">{asrMessage}</p>}
      {asrResults.length > 0 && <div className="cv-chunk-list"><strong>ASR review · {asrResults.length} candidates · tick only after checking the original audio</strong>{asrResults.map((item, index) => <div className="cv-chunk-row" key={index}><label className="cv-asr-review-choice"><input type="checkbox" checked={asrSelectedIndices.includes(index)} onChange={event => setAsrSelectedIndices(current => event.target.checked ? [...current, index] : current.filter(value => value !== index))}/><span>မူရင်းအသံနဲ့ တိုက်စစ်ပြီး မှန်ကန်ကြောင်း အတည်ပြုပြီး</span></label><span>{formatDuration(item.startMs / 1000)} – {formatDuration(item.endMs / 1000)}</span><strong>{item.confidence === null ? "Unscored · review required" : item.verification === "needs-review" ? `${item.confidence}% · review required` : `${item.confidence}% token confidence · manual check required`}</strong><small>{item.text}</small></div>)}</div>}
      <p className="cv-tool-note">ASR uses the configured speech provider. Results have approximate chunk-level timestamps and no token-confidence scores, so every candidate is marked review-required. Results have approximate chunk-level timestamps and no token-confidence scores, so every candidate is marked review-required. Verify each line against the original audio before adding it to the script.</p>

      {subtitleCues.length > 0 && <div className="cv-cue-summary"><Clock3 size={15}/><strong>{subtitleCues.length} verified timed cues imported</strong><span>{formatDuration(subtitleCues[subtitleCues.length - 1].endMs / 1000)}</span><button aria-label="Clear imported subtitle timing" onClick={() => { setSubtitleCues([]); setSubtitleMessage("Subtitle timing cleared. The script text remains."); }}><Trash2 size={15}/></button></div>}
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>03</span><div><h2>Prepare your script</h2><p>Paste or write narration, one subtitle line per row</p></div></div>
      <label className="cv-field-label" htmlFor="cv-source-text">မူရင်းဇာတ်လမ်းစာသား (တရုတ်စာ / အခြားဘာသာ)</label>
      <textarea id="cv-source-text" className="cv-script-editor" value={sourceText} onChange={e => { setSourceText(e.target.value); setChatGptImportMessage(""); }} placeholder="ဘာသာပြန်လိုတဲ့ မူရင်းဇာတ်လမ်းစာသားကို ဒီနေရာမှာ ထည့်ပါ..." />
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--secondary" onClick={copyOriginalForChatGPT} disabled={!sourceText.trim()}><Copy size={15}/> ChatGPT အတွက် မူရင်း Script Copy</button>
      </div>
      <label className="cv-field-label" htmlFor="cv-chatgpt-translation">ChatGPT မှ ပြန်ရလာသော JSON ဘာသာပြန်စာသား</label>
      <textarea id="cv-chatgpt-translation" className="cv-script-editor" value={chatGptTranslationText} onChange={e => setChatGptTranslationText(e.target.value)} placeholder='{"translations":[{"id":1,"text":"မြန်မာဘာသာပြန်စာသား"}]}' />
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={importChatGPTTranslation} disabled={!sourceText.trim() || !chatGptTranslationText.trim()}>ChatGPT ဘာသာပြန် Script ပြန်ထည့်မည်</button>
      </div>
      {chatGptImportMessage && <p className="cv-import-message" role="status">{chatGptImportMessage}</p>}
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={translateSourceText} disabled={!sourceText.trim() || translationBusy}>
          {translationBusy ? "အခမဲ့ AI ဖြင့် ဘာသာပြန်နေသည်..." : "အခမဲ့ AI ဖြင့် မြန်မာဘာသာပြန်မည်"}
        </button>
      </div>
      {translationBusy && <div className="cv-transfer-progress" role="status" aria-live="polite"><div><span>အခမဲ့ AI မြန်မာဘာသာပြန်နေသည် · ခန့်မှန်းတိုးတက်မှု</span><strong>{translationProgress}%</strong></div><progress max="100" value={translationProgress}/></div>}
      {!translationBusy && translationProgress === 100 && <div className="cv-transfer-progress" role="status"><div><span>အခမဲ့ AI ဘာသာပြန်ပြီးပါပြီ</span><strong>100%</strong></div><progress max="100" value={100}/></div>}
      {translationMessage && <p className="cv-import-message" role="status">{translationMessage}</p>}
      <label className="cv-field-label" htmlFor="cv-burmese-script">မြန်မာဇာတ်ကြောင်း / Thiha အသံထုတ်မည့်စာသား</label>
      <textarea id="cv-burmese-script" className="cv-script-editor" value={script} onChange={e => { setScript(e.target.value); setSubtitleCues([]); }} placeholder="မြန်မာဇာတ်ကြောင်းကို ဒီနေရာမှာ ရေးပါ သို့မဟုတ် ဘာသာပြန်ပြီး ထည့်သွင်းပါ..."/>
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
      <div className="cv-studio-step"><span>04</span><div><h2>Split planning</h2><p>Organize script lines into recap-sized chunks</p></div></div>
      <label className="cv-field-label" htmlFor="cv-split">Target chunk length</label>
      <select id="cv-split" className="cv-field" value={splitMinutes} onChange={e => setSplitMinutes(e.target.value)}>
        <option value="1">1 minute</option><option value="3">3 minutes</option><option value="5">5 minutes</option><option value="10">10 minutes</option>
      </select>
      <div className="cv-chunk-summary"><Scissors size={17}/><strong>{chunks.length}</strong><span>script chunks · approximately {splitMinutes} minute target each</span></div>
      {chunks.length > 0 && <div className="cv-chunk-list">{chunks.map((chunk, index) => <div className="cv-chunk-row" key={index}><span>CHUNK {index + 1}</span><strong>{chunk.length} lines</strong><small>{chunk[0].slice(0, 72)}</small><button className="cv-chunk-export" onClick={() => saveTextFile(`${project.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-chunk-${index + 1}.txt`, chunk.join("\n"), "text/plain;charset=utf-8")} aria-label={`Export chunk ${index + 1}`}><Download size={14}/></button></div>)}</div>}
      <p className="cv-tool-note">Script chunks are planning only. Use the FFmpeg button in Step 01 to physically split the uploaded video into real MP4 files.</p>
    </section>

    <section className="cv-studio-panel">
      <div className="cv-studio-step"><span>05</span><div><h2>Burmese voice narration</h2><p>Generate speech with Microsoft Edge TTS · Thiha voice</p></div></div>
      <div className="cv-tts-voice"><strong>my-MM-ThihaNeural</strong><span>Thiha · Myanmar Burmese</span></div>
      <p className="cv-tool-note">Generate audio from the current script. For reliable processing, each request supports up to 5,000 characters. Split longer scripts into chunks first.</p>
      <div className="cv-tool-actions">
        <button className="cv-button cv-button--primary" onClick={generateThihaTts} disabled={!script.trim() || ttsGenerating}><Video size={15}/>{ttsGenerating ? "Generating Thiha audio..." : "Generate Thiha voice"}</button>
        {ttsUrl && <a className="cv-button cv-button--secondary cv-tts-download" href={ttsUrl} download="thiha-narration.mp3"><Download size={15}/> Download MP3</a>}
      </div>
      {ttsUrl && <audio className="cv-tts-player" controls preload="none" src={ttsUrl}>Your browser does not support audio playback.</audio>}
      {ttsMessage && <p className="cv-import-message" role="status">{ttsMessage}</p>}
    </section>

    <section className="cv-studio-next"><Film size={22}/><div><strong>Continue editing</strong><p>Use free AI translation in the script editor, then review the Burmese narration before generating Thiha voice audio, speech-aligned Burmese subtitles, and a final MP4.</p><Link className="cv-button cv-button--secondary" to="/studio/timeline">Open Timeline Editor</Link></div></section>
    <Link className="cv-back" to="/">← Back to Cinema Vault</Link>
  </div>;
}