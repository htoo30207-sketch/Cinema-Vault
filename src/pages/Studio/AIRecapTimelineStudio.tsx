import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Link } from "react-router-dom";
import { Download, Film, Scissors, Subtitles, Upload, WandSparkles, Image as ImageIcon, AudioLines, Plus, Trash2 } from "lucide-react";
import { parseSubtitleFile, type SubtitleCue } from "../../utils/subtitleParser";

type VideoRecord = { id: string; filename: string; duration: number; size: number; format: string };
type OutputClip = { filename: string; url: string; duration: number; size: number };
type SubtitleFile = { filename: string; url: string; size: number };
const MAX_UPLOAD = 500 * 1024 * 1024;
const MAX_VIDEO_DURATION_SECONDS = 10 * 60;
async function readVideoDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve, reject) => {
      const probe = document.createElement("video");
      probe.preload = "metadata";
      probe.onloadedmetadata = () => {
        const duration = probe.duration;
        probe.src = "";
        if (!Number.isFinite(duration) || duration <= 0) reject(new Error("ဗီဒီယိုအချိန်ကို မဖတ်နိုင်ပါ။"));
        else resolve(duration);
      };
      probe.onerror = () => reject(new Error("ဗီဒီယိုဖိုင်ကို ဖတ်မရပါ။ Format ကို စစ်ဆေးပါ။"));
      probe.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
const timeLabel = (value: number) => {
  const n = Math.max(0, Number.isFinite(value) ? value : 0);
  return `${Math.floor(n / 60).toString().padStart(2, "0")}:${(n % 60).toFixed(1).padStart(4, "0")}`;
};
function spokenCueText(value: string): string {
  const match = String(value || "").trim().match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
  return match ? match[2].trim() : String(value || "");
}

function cleanNarrationForSubtitles(value: string): string {
  return String(value || "")
    .replace(/\r/g, "")
    .split("\n")
    .filter(line => !/^\s*\[(?:CHECK|CAST|WHO|END)\b/i.test(line))
    .map(line => line
      .replace(/^\s*\[\d+\]\s*/u, "")
      .replace(/^\s*L\d+\s+/u, "")
      .trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function splitScript(value: string): SubtitleCue[] {
  const cleaned = cleanNarrationForSubtitles(value);
  const sourceLines = cleaned.split(/\n+/u).map(line => line.trim()).filter(Boolean);
  const texts: string[] = [];
  const segmenter = new Intl.Segmenter("my", { granularity: "grapheme" });
  const maxCueGraphemes = 76;
  const pushSentence = (prefix: string, sentence: string) => {
    let remaining = Array.from(segmenter.segment(sentence), part => part.segment);
    while (remaining.length) {
      if (remaining.length <= maxCueGraphemes) {
        const finalText = remaining.join("").trim();
        if (finalText) texts.push(prefix + finalText);
        break;
      }
      let breakAt = -1;
      const minBreak = Math.max(32, maxCueGraphemes - 24);
      for (let i = maxCueGraphemes; i >= minBreak; i -= 1) {
        if (/^[\s၊။!?]$/u.test(remaining[i - 1])) { breakAt = i; break; }
      }
      if (breakAt < 0) {
        for (let i = maxCueGraphemes; i >= minBreak; i -= 1) {
          if (/^[\s]$/u.test(remaining[i - 1])) { breakAt = i; break; }
        }
      }
      if (breakAt < 0) breakAt = maxCueGraphemes;
      const part = remaining.splice(0, breakAt).join("").trim();
      if (part) texts.push(prefix + part);
      while (remaining.length && /^[\s၊]$/u.test(remaining[0])) remaining.shift();
    }
  };
  for (const sourceLine of sourceLines) {
    const match = sourceLine.match(/^([^:：]{1,40})\s*[:：]\s*(.+)$/u);
    const prefix = match ? match[1].trim() + ": " : "";
    const body = match ? match[2].trim() : sourceLine;
    const sentences = body.split(/(?<=[။!?])\s*/u).map(sentence => sentence.trim()).filter(Boolean);
    for (const sentence of sentences) pushSentence(prefix, sentence);
  }
  if (!texts.length || texts.length > 400) return [];
  return texts.map((text, i) => ({ id: i + 1, startMs: 0, endMs: 0, text }));
}

const panel: CSSProperties = { margin: "16px 0", padding: 18, borderRadius: 16, border: "1px solid #ffffff18", background: "#12141d" };
const field: CSSProperties = { width: "100%", minWidth: 0, minHeight: 42, padding: "9px 11px", borderRadius: 9, border: "1px solid #ffffff24", background: "#090b12", color: "#f5f5f7", fontSize: 12 };
const button: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7, minHeight: 40, padding: "9px 13px", border: 0, borderRadius: 9, background: "#e83e53", color: "white", fontWeight: 700, fontSize: 11 };

export default function AIRecapTimelineStudio() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [video, setVideo] = useState<VideoRecord | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [narrationAudioFiles, setNarrationAudioFiles] = useState<File[]>([]);
  const [audioTrackSettings, setAudioTrackSettings] = useState<Array<{ startSeconds: string; volume: number; kind: "narration" | "bgm" | "sfx" }>>([]);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState("");
  const [voiceTone, setVoiceTone] = useState("neutral");
  const [logoWidth, setLogoWidth] = useState(22);
  const [logoX, setLogoX] = useState(50);
  const [logoY, setLogoY] = useState(12);
  const [narration, setNarration] = useState("");
  const [proofreadBusy, setProofreadBusy] = useState(false);
  const [voice, setVoice] = useState("my-MM-ThihaNeural");
  const [autoSpeakerSegments, setAutoSpeakerSegments] = useState<Array<{ startMs: number; endMs: number; gender: string; confidence: number; voice: string | null }>>([]);
  const [autoSpeakerCueVoices, setAutoSpeakerCueVoices] = useState<Array<{ cueIndex: number; voice: string; confidence: number }>>([]);
  const [speakerDetectionBusy, setSpeakerDetectionBusy] = useState(false);
  const [myVoice1Id, setMyVoice1Id] = useState("IKne3meq5aSn9XLyUdCD");
  const [myVoice2Id, setMyVoice2Id] = useState("iP95p4xoKVk53GoZ742B");
  const [customVoiceId, setCustomVoiceId] = useState("");
  const [individualVoice, setIndividualVoice] = useState("my-MM-ThihaNeural");
  const [individualVoiceId, setIndividualVoiceId] = useState("IKne3meq5aSn9XLyUdCD");
  const [individualVoiceBusy, setIndividualVoiceBusy] = useState(false);
  const [individualVoiceMessage, setIndividualVoiceMessage] = useState("");
  const [individualVoiceAudio, setIndividualVoiceAudio] = useState<File | null>(null);
  const [individualVoiceAudioUrl, setIndividualVoiceAudioUrl] = useState("");
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [sourceAudioVolume, setSourceAudioVolume] = useState(0.18);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [sceneBySceneSync, setSceneBySceneSync] = useState(true);
  const [precisionAudioSync, setPrecisionAudioSync] = useState(false);
  const [subtitlePasteText, setSubtitlePasteText] = useState("");
  const [subtitleSize, setSubtitleSize] = useState(22);
  const [subtitleFont, setSubtitleFont] = useState<"Noto Sans Myanmar" | "Padauk">("Noto Sans Myanmar");
  const [subtitleEnabled, setSubtitleEnabled] = useState(true);
  const [subtitleSizeLevel, setSubtitleSizeLevel] = useState<"1L" | "2L">("1L");
  const [subtitleY, setSubtitleY] = useState(8);
  const [subtitleColor, setSubtitleColor] = useState("#FFFFFF");
  const [subtitleOutlineColor, setSubtitleOutlineColor] = useState("#000000");
  const [subtitleOutlineWidth, setSubtitleOutlineWidth] = useState(2);
  const [subtitleShadow, setSubtitleShadow] = useState(1);
  const [subtitleBold, setSubtitleBold] = useState(true);
  const [subtitleBackgroundEnabled, setSubtitleBackgroundEnabled] = useState(true);
  const [subtitleBackgroundColor, setSubtitleBackgroundColor] = useState("#000000");
  const [subtitleBackgroundOpacity, setSubtitleBackgroundOpacity] = useState(65);
  const [aspect, setAspect] = useState("9:16");
  const [resolution, setResolution] = useState("720");
  const [watermark, setWatermark] = useState("");
  const [watermarkSize, setWatermarkSize] = useState(22);
  const [watermarkX, setWatermarkX] = useState(50);
  const [watermarkY, setWatermarkY] = useState(12);
  const [blurMasks, setBlurMasks] = useState<Array<{ id: string; x: number; y: number; width: number; height: number }>>([]);
  const [jobId, setJobId] = useState("");
  const [jobStatus, setJobStatus] = useState("");
  const [jobProgress, setJobProgress] = useState(0);
  const [jobMessage, setJobMessage] = useState("");
  const [exported, setExported] = useState<OutputClip | null>(null);
  const [subtitleFile, setSubtitleFile] = useState<SubtitleFile | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const exportedPreviewRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!file) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!exported) return;
    const frame = window.requestAnimationFrame(() => {
      exportedPreviewRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [exported]);

  useEffect(() => {
    try {
      const handoff = localStorage.getItem("cinema-vault-storytelling-handoff-v1");
      if (!handoff) return;
      const parsed = JSON.parse(handoff) as { narration?: string };
      const incoming = typeof parsed.narration === "string" ? parsed.narration.trim() : "";
      if (incoming) {
        setNarration(current => current.trim() ? current : incoming);
        setJobMessage("Studio မှ Storytelling စာသားကို အလိုအလျောက် လက်ခံရရှိပါပြီ။ ဒီစာသားကိုပဲ Thiha / Nilar အသံထုတ်ရန် အသုံးပြုပါမည်။");
      }
      localStorage.removeItem("cinema-vault-storytelling-handoff-v1");
    } catch {
      setJobMessage("Storytelling စာသားကို လက်ခံဖတ်မရပါ။ Studio မှ Timeline Studio သို့ ပြန်ဖွင့်ပါ။");
    }
  }, []);

  useEffect(() => {
    if (!logoFile) { setLogoPreviewUrl(""); return; }
    const url = URL.createObjectURL(logoFile);
    setLogoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  useEffect(() => {
    if (!individualVoiceAudio) { setIndividualVoiceAudioUrl(""); return; }
    const url = URL.createObjectURL(individualVoiceAudio);
    setIndividualVoiceAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [individualVoiceAudio]);

  useEffect(() => {
    setIndividualVoiceAudio(null);
    setIndividualVoiceMessage("");
  }, [narration, individualVoice, individualVoiceId, voiceTone, speed, volume]);

  useEffect(() => {
    if (individualVoice === "elevenlabs:myvoice1") setIndividualVoiceId(myVoice1Id);
    else if (individualVoice === "elevenlabs:myvoice2") setIndividualVoiceId(myVoice2Id);
    else if (individualVoice === "elevenlabs:custom") setIndividualVoiceId("");
  }, [individualVoice]);

  useEffect(() => {
    if (!jobId || jobStatus === "completed" || jobStatus === "failed") return;
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Export status မရပါ။");
        if (!active) return;
        const job = data.job;
        setJobStatus(job.status);
        setJobProgress(Number(job.progress || 0));
        if (job.status === "failed") setJobMessage(job.error || "Export မအောင်မြင်ပါ။");
        if (job.status === "completed") {
          if (job.clips?.[0]) setExported(job.clips[0]);
          if (job.subtitleFile?.url) setSubtitleFile(job.subtitleFile);
          setJobMessage(job.audioVideoSync === "sync-limited"
            ? "MP4 Export ပြီးပါပြီ။ Video ကို ၁၅% ထက်ပိုမနှေးစေထားသောကြောင့် အချို့နေရာတွင် အသံနဲ့ Video မညီနိုင်ပါ။ အသံအမြန်နှုန်းကို မပြောင်းထားပါ။"
            : "MP4 နဲ့ အသံအချိန်ကိုက် SRT Export ပြီးပါပြီ။");
        }
      } catch (error) {
        if (active) setJobMessage(error instanceof Error ? error.message : "Export status စစ်မရပါ။");
      }
    };
    const timer = window.setInterval(poll, 1800);
    poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [jobId, jobStatus]);

  const generatedCues = useMemo(() => {
    // Narration is the single source of truth for every visible/exported subtitle.
    // Imported SRT/VTT timing is reused only when every cue matches the exact
    // narration sentence at the same index; imported wording is never displayed.
    const narrationCues = splitScript(narration);
    if (!subtitleCues.length || subtitleCues.length !== narrationCues.length) return narrationCues;
    const sameText = narrationCues.every((cue, index) =>
      cue.text.normalize("NFC").trim() === String(subtitleCues[index]?.text || "").normalize("NFC").trim()
    );
    if (!sameText) return narrationCues;
    return narrationCues.map((cue, index) => ({
      ...cue,
      startMs: subtitleCues[index].startMs,
      endMs: subtitleCues[index].endMs
    }));
  }, [subtitleCues, narration]);
  useEffect(() => {
    setAutoSpeakerSegments([]);
    setAutoSpeakerCueVoices([]);
  }, [narration]);

  async function uploadSource() {
    if (!file) return;
    if (file.size > MAX_UPLOAD) { setMessage("ဗီဒီယိုဖိုင် 500 MB ထက် မကျော်ရပါ။"); return; }
    setUploading(true); setUploadProgress(0); setMessage(""); setVideo(null);
    try {
      const duration = await readVideoDuration(file);
      if (duration > MAX_VIDEO_DURATION_SECONDS) {
        throw new Error("ဗီဒီယိုအရှည်သည် ၁၀ မိနစ်ထက် မကျော်ရပါ။");
      }
      const form = new FormData(); form.append("video", file);
      const result = await new Promise<any>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", "/api/upload");
        request.upload.onprogress = event => { if (event.lengthComputable) setUploadProgress(Math.round(event.loaded / event.total * 100)); };
        request.onload = () => {
          let body: any = {};
          try { body = JSON.parse(request.responseText || "{}"); } catch {}
          if (request.status >= 200 && request.status < 300) resolve(body);
          else reject(new Error(body.error || "Video upload မအောင်မြင်ပါ။"));
        };
        request.onerror = () => reject(new Error("Network error during upload."));
        request.send(form);
      });
      setVideo(result.video);
      setMessage("Video Upload အောင်မြင်ပါပြီ။");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Upload မအောင်မြင်ပါ။"); }
    finally { setUploading(false); }
  }

  function dragOverlay(event: ReactPointerEvent<HTMLElement>, target: "subtitle" | "watermark" | "logo" | "mask", maskId?: string) {
    const element = previewRef.current;
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const currentMask = blurMasks.find(mask => mask.id === maskId);
    const startSubtitleY = subtitleY;
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - startX) / rect.width * 100;
      const dy = (e.clientY - startY) / rect.height * 100;
      const x = (e.clientX - rect.left) / rect.width * 100;
      const y = (e.clientY - rect.top) / rect.height * 100;
      // Move relative to the initial pointer position so touching the caption does not make it jump.
      if (target === "subtitle") setSubtitleY(Math.max(2, Math.min(40, startSubtitleY - dy)));
      if (target === "watermark") { setWatermarkX(Math.max(0, Math.min(100, x))); setWatermarkY(Math.max(0, Math.min(100, 100 - y))); }
      if (target === "logo") {
        setLogoX(Math.max(0, Math.min(100 - logoWidth, logoX + dx)));
        setLogoY(Math.max(0, Math.min(70, logoY + dy)));
      }
      if (target === "mask" && currentMask) {
        setBlurMasks(items => items.map(mask => mask.id === maskId ? {
          ...mask,
          x: Math.max(0, Math.min(100 - mask.width, currentMask.x + dx)),
          y: Math.max(0, Math.min(100 - mask.height, currentMask.y + dy))
        } : mask));
      }
    };
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function resizeSubtitle(event: ReactPointerEvent<HTMLSpanElement>) {
    const element = previewRef.current;
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startSize = subtitleSize;
    const move = (e: PointerEvent) => {
      const delta = (e.clientX - startX) / rect.width * 100;
      setSubtitleSize(Math.round(Math.max(14, Math.min(42, startSize + delta))));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function resizeLogo(event: ReactPointerEvent<HTMLSpanElement>) {
    const element = previewRef.current;
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = logoWidth;
    const move = (e: PointerEvent) => {
      const delta = (e.clientX - startX) / rect.width * 100;
      setLogoWidth(Math.max(5, Math.min(60, startWidth + delta)));
    };
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function resizeMask(event: ReactPointerEvent<HTMLDivElement>, maskId: string) {
    const element = previewRef.current;
    const mask = blurMasks.find(item => item.id === maskId);
    if (!element || !mask) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = element.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (e: PointerEvent) => {
      const widthDelta = (e.clientX - startX) / rect.width * 100;
      const heightDelta = (e.clientY - startY) / rect.height * 100;
      setBlurMasks(items => items.map(item => item.id === maskId ? {
        ...item,
        width: Math.max(3, Math.min(100 - item.x, mask.width + widthDelta)),
        height: Math.max(3, Math.min(100 - item.y, mask.height + heightDelta))
      } : item));
    };
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  async function detectSpeakersAutomatically() {
    if (!video) { setJobMessage("အရင်ဆုံး မူရင်းဗီဒီယိုကို Upload လုပ်ပါ။"); return; }
    if (!narration.trim()) { setJobMessage("Auto Speaker Detection မလုပ်မီ Storytelling မြန်မာစာသားကို ထည့်ပါ။"); return; }
    setSpeakerDetectionBusy(true);
    setJobMessage("မူရင်း Video အသံနဲ့ Storytelling စာကြောင်းတွေကို AI က အဓိပ္ပာယ်အလိုက် တိုက်ဆိုင်စစ်ဆေးနေပါတယ်။");
    try {
      const response = await fetch(`/api/videos/${video.id}/speaker-detection`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ narrationText: narration }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Speaker Detection မအောင်မြင်ပါ။");
      const segments = Array.isArray(result.segments) ? result.segments : [];
      if (!segments.length) throw new Error("စကားပြောသူအသံကို မခွဲခြားနိုင်ပါ။ မူရင်းဗီဒီယိုအသံကို စစ်ပါ။");
      setAutoSpeakerSegments(segments);
      const cueVoices = Array.isArray(result.cueAssignments) ? result.cueAssignments : [];
      setAutoSpeakerCueVoices(cueVoices);
      const male = cueVoices.filter((item: any) => item.voice === "my-MM-ThihaNeural").length;
      const female = cueVoices.filter((item: any) => item.voice === "my-MM-NilarNeural").length;
      const defaults = Math.max(0, generatedCues.length - cueVoices.length);
      setJobMessage(`AI အဓိပ္ပာယ်တိုက်ဆိုင်မှု — Thiha ${male} ကြောင်း၊ Nilar ${female} ကြောင်း။ ကျန် ${defaults} ကြောင်းကို မူရင်းဗီဒီယိုအသံအပိုင်းနှင့် အချိန်အလိုက် ထပ်မံချိန်ညှိပြီး Export လုပ်ပါမည်။`);
    } catch (error) {
      setAutoSpeakerSegments([]);
      setAutoSpeakerCueVoices([]);
      setJobMessage(error instanceof Error ? error.message : "Speaker Detection မအောင်မြင်ပါ။");
    } finally {
      setSpeakerDetectionBusy(false);
    }
  }

  async function generateIndividualVoice() {
    if (!narration.trim()) { setIndividualVoiceMessage("အသံထုတ်ရန် ဇာတ်ကြောင်းစာသား အရင်ထည့်ပါ။"); return; }
    const selectedVoiceId = individualVoice.startsWith("elevenlabs:") ? individualVoiceId.trim() : "";
    if (individualVoice.startsWith("elevenlabs:") && !/^[A-Za-z0-9_-]{8,64}$/.test(selectedVoiceId)) {
      setIndividualVoiceMessage("မှန်ကန်တဲ့ ElevenLabs Voice ID ထည့်ပါ။");
      return;
    }
    if (!["gemini:charon"].includes(individualVoice) && !individualVoice.startsWith("elevenlabs:") && voiceTone !== "neutral") {
      setIndividualVoiceMessage("Thiha၊ Nilar နဲ့ Giuseppe မှာ Voice Tone ကို Normal ထားပေးပါ။");
      return;
    }
    setIndividualVoiceBusy(true);
    setIndividualVoiceAudio(null);
    setIndividualVoiceMessage("ရွေးထားတဲ့ အသံတစ်မျိုးတည်းနဲ့ ဇာတ်ကြောင်းကို ထုတ်လုပ်နေပါတယ်…");
    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: narration.trim(), voice: individualVoice, voiceId: selectedVoiceId, tone: voiceTone, speed, volume })
      });
      const started = await response.json();
      if (!response.ok || !started.jobId) throw new Error(started.error || "အသံထုတ်လုပ်မှု စတင်မရပါ။");
      let audioUrl = "";
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 1500));
        const statusResponse = await fetch("/api/jobs/" + encodeURIComponent(started.jobId), { cache: "no-store" });
        const statusData = await statusResponse.json();
        if (!statusResponse.ok) throw new Error(statusData.error || "အသံထုတ်လုပ်မှု အခြေအနေ မရပါ။");
        if (statusData.job?.status === "failed") throw new Error(statusData.job.error || "အသံထုတ်လုပ်မှု မအောင်မြင်ပါ။");
        if (statusData.job?.status === "completed" && statusData.job.audio?.url) {
          audioUrl = statusData.job.audio.url;
          break;
        }
      }
      if (!audioUrl) throw new Error("အသံထုတ်လုပ်ချိန် ကျော်လွန်သွားပါတယ်။ ထပ်စမ်းကြည့်ပါ။");
      const audioResponse = await fetch(audioUrl, { cache: "no-store" });
      if (!audioResponse.ok) throw new Error("ထုတ်ပြီးသား အသံဖိုင်ကို ရယူမရပါ။");
      const audioBlob = await audioResponse.blob();
      if (!audioBlob.size) throw new Error("ထုတ်ပြီးသား အသံဖိုင် ဗလာဖြစ်နေပါတယ်။");
      const audioFile = new File([audioBlob], "individual-voice-" + Date.now() + ".mp3", { type: "audio/mpeg" });
      setIndividualVoiceAudio(audioFile);
      setIndividualVoiceMessage("အသံထုတ်လုပ်မှု အောင်မြင်ပါပြီ။ အောက်က Audio ကို နားထောင်ပြီး MP4 Export လုပ်နိုင်ပါပြီ။");
    } catch (error) {
      setIndividualVoiceMessage(error instanceof Error ? error.message : "အသံထုတ်လုပ်မှု မအောင်မြင်ပါ။");
    } finally {
      setIndividualVoiceBusy(false);
    }
  }

  async function exportProject() {
    if (!video) return;
    const activeVoice = individualVoiceAudio ? individualVoice : voice;
    const selectedElevenLabsId = individualVoiceAudio
      ? (individualVoice.startsWith("elevenlabs:") ? individualVoiceId : "")
      : voice === "elevenlabs:myvoice1" ? myVoice1Id : voice === "elevenlabs:myvoice2" ? myVoice2Id : voice === "elevenlabs:custom" ? customVoiceId : "";
    if (activeVoice.startsWith("elevenlabs:") && !/^[A-Za-z0-9_-]{8,64}$/.test(selectedElevenLabsId)) { setJobMessage("ရွေးထားသော ElevenLabs Voice အတွက် မှန်ကန်သည့် Voice ID ထည့်ပါ။"); return; }
    if (!narration.trim()) { setJobMessage("မြန်မာဇာတ်ကြောင်းစာသား ထည့်ပါ။"); return; }
    if (!generatedCues.length) { setJobMessage("စာကြောင်း ၂၀၀ အထိသာ Export လုပ်နိုင်ပါတယ်။"); return; }
    const speakerVoiceMap: Record<string, string> = {};
    const exportVoice = activeVoice === "auto:thiha-nilar" ? "my-MM-ThihaNeural" : activeVoice;
    const exportAutoSpeakerSegments = individualVoiceAudio ? [] : autoSpeakerSegments;
    const exportAutoSpeakerCueVoices = individualVoiceAudio ? [] : autoSpeakerCueVoices;
    // A freshly generated individual narration replaces older narration tracks;
    // keep only the user's BGM and SFX tracks alongside it.
    const additionalAudioFiles = individualVoiceAudio
      ? narrationAudioFiles.filter((_, index) => audioTrackSettings[index]?.kind !== "narration")
      : narrationAudioFiles;
    const additionalAudioTrackSettings = individualVoiceAudio
      ? audioTrackSettings.filter(item => item.kind !== "narration")
      : audioTrackSettings;
    if (individualVoiceAudio && additionalAudioFiles.length > 9) {
      setJobMessage("Individual Voice အပါအဝင် Audio Track ၁၀ ခုထက် မပိုရပါ။");
      return;
    }
    if (activeVoice === "auto:thiha-nilar" && !autoSpeakerSegments.length) {
      setJobMessage("Thiha + Nilar ကို အလိုအလျောက်သုံးရန် မူရင်း Video ကို Upload လုပ်ပြီး Auto Speaker Detection ကို အရင်နှိပ်ပါ။"); return;
    }
    if (exportAutoSpeakerSegments.length && (!["my-MM-ThihaNeural", "my-MM-NilarNeural"].includes(exportVoice) || voiceTone !== "neutral")) {
      setJobMessage("Auto Speaker အတွက် Thiha သို့မဟုတ် Nilar ကိုရွေးပြီး Voice Tone ကို Neutral ထားပါ။"); return;
    }
    // Subtitle wording is generated from narration above, so a second
    // client-side text-equality gate is both redundant and prone to false
    // negatives when punctuation, speaker labels, or line breaks differ.
    // The server independently rebuilds canonical subtitle text from narration.
    if (!generatedCues.length) {
      setJobMessage("Narration စာသားကို Subtitle အဖြစ် ခွဲမရပါ။ စာကြောင်း ၂၀၀ ထက်မပိုအောင် ပြင်ပါ။"); return;
    }
    setExported(null); setSubtitleFile(null); setJobStatus("starting"); setJobMessage("");
    try {
      let audioAssetIds: string[] = [];
      let logoAssetId: string | null = null;
      if (additionalAudioFiles.length || logoFile || individualVoiceAudio) {
        const assets = new FormData();
        if (individualVoiceAudio) assets.append("narrationAudio", individualVoiceAudio);
        additionalAudioFiles.forEach(item => assets.append("narrationAudio", item));
        if (logoFile) assets.append("logo", logoFile);
        const uploadResponse = await fetch("/api/recap-assets", { method: "POST", body: assets });
        const uploaded = await uploadResponse.json();
        if (!uploadResponse.ok) throw new Error(uploaded.error || "Narration Audio / Logo Upload မအောင်မြင်ပါ။");
        audioAssetIds = (uploaded.audioAssets || []).map((item: { id: string }) => item.id);
        logoAssetId = uploaded.logoAsset?.id || null;
      }
      const response = await fetch(`/api/videos/${video.id}/recap-export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          segments: [{ start: 0, end: video.duration }],
          narrationText: narration.trim(),
          // Scene sync uses imported timestamps when present; otherwise the backend
          // derives source intervals from narration sentence weights and measured TTS durations.
          autoSceneSync: sceneBySceneSync,
          precisionAudioSync,
          subtitles: generatedCues.map(cue => ({ ...cue, startMs: (sceneBySceneSync || exportAutoSpeakerSegments.length > 0) ? cue.startMs : 0, endMs: (sceneBySceneSync || exportAutoSpeakerSegments.length > 0) ? cue.endMs : 0 })),
          voice: exportVoice, voiceId: selectedElevenLabsId, speakerVoiceMap,
          autoSpeakerSegments: exportAutoSpeakerSegments, autoSpeakerCueVoices: exportAutoSpeakerCueVoices.length ? exportAutoSpeakerCueVoices : null,
          voiceTone: individualVoiceAudio ? "neutral" : voiceTone,
          speed: individualVoiceAudio ? 1 : speed, volume: individualVoiceAudio ? 1 : volume,
          sourceAudioVolume, audioAssetIds,
          audioAssetTracks: [
            ...(individualVoiceAudio ? [{ startSeconds: null, volume: 1, kind: "narration" as const }] : []),
            ...additionalAudioTrackSettings.map(item => ({ startSeconds: item.startSeconds.trim() === "" ? null : Number(item.startSeconds), volume: item.volume, kind: item.kind }))
          ], logoAssetId,
          logoWidth, logoX, logoY, aspectRatio: aspect, outputSize: Number(resolution),
          subtitleFontSize: subtitleSize, subtitleFont, subtitleSizeLevel, subtitleEnabled, subtitlePosition: subtitleY, subtitleColor, subtitleOutlineColor, subtitleOutlineWidth, subtitleShadow, subtitleBold, subtitleBackgroundEnabled, subtitleBackgroundColor, subtitleBackgroundOpacity, subtitlePreviewWidth: previewRef.current?.getBoundingClientRect().width || 560,
          watermark, watermarkSize, watermarkX, watermarkY, blurMasks: blurMasks.map(({ x, y, width, height }) => ({ x, y, width, height }))
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Export စတင်မရပါ။");
      setJobId(data.job.id); setJobStatus("processing"); setJobProgress(0);
      setJobMessage("Video၊ Narration နဲ့ Subtitle ကို FFmpeg ဖြင့် ပေါင်းစပ်နေပါတယ်။");
    } catch (error) {
      setJobStatus("failed"); setJobMessage(error instanceof Error ? error.message : "Export မအောင်မြင်ပါ။");
    }
  }

  const sectionTitle = (number: string, title: string, note: string) => <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16 }}><span style={{ width: 36, height: 36, display: "grid", placeItems: "center", borderRadius: 10, background: "#2b1720", color: "#ff6572", fontWeight: 800 }}>{number}</span><div><h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2><p style={{ margin: "4px 0 0", color: "#999cab", fontSize: 10 }}>{note}</p></div></div>;

  const previewText = spokenCueText(generatedCues[0]?.text || "");
  const previewWidth = previewRef.current?.getBoundingClientRect().width || 560;
  const previewHeight = previewWidth * (aspect === "9:16" ? 16 / 9 : aspect === "16:9" ? 9 / 16 : 1);
  const previewGraphemes = Array.from(new Intl.Segmenter("my", { granularity: "grapheme" }).segment(previewText)).length;
  const previewCharsPerLine = Math.max(10, Math.floor((previewWidth * 0.90) / (subtitleSize * 0.96)));
  const previewLineCount = Math.max(1, Math.ceil(previewGraphemes / previewCharsPerLine));
  const previewSubtitleSize = Math.max(12, Math.min(subtitleSize, Math.floor((previewHeight * 0.28) / (previewLineCount * 1.45))));
  const previewHalfHeightPercent = (previewSubtitleSize * 1.45 * previewLineCount / 2 / previewHeight) * 100;
  const previewCenterY = Math.max(4 + previewHalfHeightPercent, Math.min(96 - previewHalfHeightPercent, 100 - subtitleY));

  return <div className="cv-page cv-studio cv-timeline-page" style={{ maxWidth: 980 }}>
    <div className="cv-page-heading"><span className="cv-kicker"><Film size={14}/> AI VIDEO PRODUCTION</span><h1 style={{ fontSize: "clamp(30px,6vw,46px)" }}>AI Recap Production Studio</h1><p className="cv-muted">Add your video, narration, background music, sound effects, logo and subtitles, then export one complete MP4.</p></div>

    <section style={panel}>
      {sectionTitle("01", "Import & Live Preview", "MP4 / MOV / M4V / WebM / MKV · ၁၀ မိနစ်အထိ · အများဆုံး 500 MB")}
      <label className="cv-upload-zone"><Upload size={22}/><strong>{file?.name || "Choose source video"}</strong><span>ဗီဒီယိုဖိုင်ရွေးပြီး Upload လုပ်ပါ</span><input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/*" onChange={e => { setFile(e.target.files?.[0] || null); setVideo(null); setExported(null); }}/></label>
      <div className="cv-tool-actions"><button style={button} onClick={uploadSource} disabled={!file || uploading}><Upload size={14}/>{uploading ? "Uploading…" : "Upload video"}</button>{video && <span className="cv-timeline-source">{video.filename} · {timeLabel(video.duration)}</span>}</div>
      {uploading && <div className="cv-transfer-progress"><div><span>Upload progress</span><strong>{uploadProgress}%</strong></div><progress max="100" value={uploadProgress}/></div>}
      {previewUrl && <div ref={previewRef} style={{ position: "relative", width: "100%", maxWidth: 560, margin: "16px auto 0", aspectRatio: aspect.replace(":", "/"), background: "#000", overflow: "hidden", borderRadius: 12, border: "1px solid #ffffff22" }}>
        <video ref={videoRef} src={previewUrl} controls playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }}/>
        {subtitleEnabled && <div onPointerDown={e => dragOverlay(e, "subtitle")} style={{ position: "absolute", left: "50%", top: `${previewCenterY}%`, bottom: "auto", transform: "translate(-50%,-50%)", width: "90%", maxWidth: "90%", maxHeight: "28%", boxSizing: "border-box", overflowY: "auto", overflowX: "hidden", padding: "4px 22px 4px 7px", color: subtitleColor, background: subtitleBackgroundEnabled ? `${subtitleBackgroundColor}${Math.round(subtitleBackgroundOpacity * 2.55).toString(16).padStart(2, "0")}` : "transparent", fontFamily: subtitleFont + ", Padauk, Myanmar Text, sans-serif", fontSize: previewSubtitleSize, fontWeight: subtitleBold ? 800 : 500, textAlign: "center", lineHeight: 1.45, whiteSpace: "normal", overflowWrap: "anywhere", wordBreak: "normal", cursor: "move", touchAction: "none", userSelect: "none", border: "1px dashed #ff6471", textShadow: `${-subtitleOutlineWidth}px 0 ${subtitleOutlineColor}, ${subtitleOutlineWidth}px 0 ${subtitleOutlineColor}, 0 ${-subtitleOutlineWidth}px ${subtitleOutlineColor}, 0 ${subtitleOutlineWidth}px ${subtitleOutlineColor}, 0 2px ${subtitleShadow * 2}px #000`, zIndex: 8 }}><span style={{ display: "block", maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}>{spokenCueText(generatedCues[0]?.text || "") || "စာတန်းကို ဒီမှာရွှေ့ပါ"}</span><span role="slider" aria-label="Resize subtitle text" title="Drag to resize subtitle" onPointerDown={resizeSubtitle} style={{ position: "absolute", right: -6, bottom: -6, width: 18, height: 18, borderRadius: 4, background: "#ff6471", border: "2px solid white", cursor: "nwse-resize", touchAction: "none", boxSizing: "border-box" }}/></div>}
        {logoPreviewUrl && <div onPointerDown={e => dragOverlay(e, "logo")} style={{ position: "absolute", left: `${logoX}%`, top: `${logoY}%`, width: `${logoWidth}%`, maxHeight: "30%", overflow: "hidden", cursor: "move", touchAction: "none", userSelect: "none", border: "1px dashed #ff6471", boxSizing: "border-box", zIndex: 5 }}><img src={logoPreviewUrl} alt="Export logo preview" draggable={false} style={{ display: "block", width: "100%", maxHeight: "100%", objectFit: "contain", pointerEvents: "none" }}/><span aria-label="Resize logo" onPointerDown={resizeLogo} style={{ position: "absolute", right: -7, bottom: -7, width: 16, height: 16, borderRadius: 3, background: "#ff6471", border: "2px solid white", cursor: "nwse-resize", touchAction: "none" }}/></div>}
        {watermark.trim() && <div onPointerDown={e => dragOverlay(e, "watermark")} style={{ position: "absolute", left: `${watermarkX}%`, bottom: `${watermarkY}%`, transform: "translate(-50%,50%)", color: "white", fontWeight: 800, fontSize: watermarkSize, textShadow: "0 1px 4px #000", cursor: "move", touchAction: "none", userSelect: "none", border: "1px dashed #ff6471", padding: 4, zIndex: 6 }}>{watermark}</div>}
        {blurMasks.map((mask, index) => <div key={mask.id} onPointerDown={e => dragOverlay(e, "mask", mask.id)} style={{ position: "absolute", left: `${mask.x}%`, top: `${mask.y}%`, width: `${mask.width}%`, height: `${mask.height}%`, background: "#7779", backdropFilter: "blur(8px)", border: "2px dashed #ff6471", boxSizing: "border-box", cursor: "move", touchAction: "none", userSelect: "none", zIndex: 4 }}><small style={{ color: "white", background: "#000b", padding: "1px 4px", pointerEvents: "none" }}>Mask {index + 1}</small><div role="slider" aria-label={`Resize Mask ${index + 1}`} onPointerDown={e => resizeMask(e, mask.id)} style={{ position: "absolute", width: 18, height: 18, right: -5, bottom: -5, borderRadius: 3, background: "#ff6471", border: "2px solid white", cursor: "nwse-resize", touchAction: "none" }}/></div>)}
      </div>}
      {message && <p className="cv-import-message" role="status">{message}</p>}
      <p className="cv-tool-note">Preview မှာ Subtitle၊ Logo နဲ့ Watermark ကို စစ်ဆေးနိုင်ပါတယ်။ Export မှာလည်း သတ်မှတ်ထားတဲ့ Position နဲ့ Size ကို အသုံးပြုပါတယ်။</p>
    </section>

    <section style={panel}>
      {sectionTitle("02", "Audio Tracks & Subtitle", "Narration၊ BGM၊ Sound Effects၊ Speed၊ Volume နဲ့ စာတန်းကို ချိန်ညှိပါ")}
      <label className="cv-upload-zone cv-subtitle-upload"><AudioLines size={20}/><strong>Upload audio tracks (MP3 / WAV / M4A)</strong><span>Narration၊ Background Music နဲ့ Sound Effects ဖိုင်များစွာ ထည့်နိုင်ပါတယ်</span><input type="file" accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/m4a,.mp3,.wav,.m4a,.aac" multiple onChange={e => { const files = Array.from(e.target.files || []); setNarrationAudioFiles(files); setAudioTrackSettings(files.map(() => ({ startSeconds: "", volume: 1, kind: "narration" as const }))); }}/></label>
      {narrationAudioFiles.length > 0 && <p className="cv-tool-note">{narrationAudioFiles.length} audio files selected · {narrationAudioFiles.map(x => x.name).join(" → ")}</p>}
      {narrationAudioFiles.length > 0 && <div style={{ marginTop: 10, padding: 12, border: "1px solid #ffffff20", borderRadius: 10 }}>
        <strong style={{ fontSize: 12 }}>Independent Audio Timeline</strong>
        <p className="cv-tool-note">Narration ကို Start Time အလွတ်ထားလျှင် အရင်ဖိုင်ပြီးမှ ဆက်မည်။ BGM သည် Video အဆုံးအထိ Loop လုပ်ပြီး Narration ပြောချိန်တွင် အသံလျှော့မည်။ SFX ကို သတ်မှတ်ချိန်တွင် တစ်ကြိမ်ဖွင့်မည်။ Track တစ်ခုချင်းစီ Volume ချိန်နိုင်သည်။</p>
        {narrationAudioFiles.map((track, index) => {
          const setting = audioTrackSettings[index] || { startSeconds: "", volume: 1, kind: "narration" as const };
          return <div key={index} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(100px,0.7fr)", gap: 8, alignItems: "end", padding: "10px 0", borderTop: "1px solid #ffffff14" }}>
            <div style={{ minWidth: 0 }}><strong style={{ display: "block", fontSize: 11, overflowWrap: "anywhere" }}>Track {index + 1} · {track.name}</strong><label className="cv-field-label">Audio Type<select style={field} value={setting.kind} onChange={e => setAudioTrackSettings(items => items.map((item, i) => i === index ? { ...item, kind: e.target.value as "narration" | "bgm" | "sfx" } : item))}><option value="narration">Narration / Voice</option><option value="bgm">Background Music (Loop + Duck)</option><option value="sfx">Sound Effect</option></select></label><label className="cv-field-label">Start Time (seconds)<input style={field} type="number" min="0" max="3600" step="0.1" placeholder={setting.kind === "narration" ? "Auto / sequential" : "0 = start with video"} value={setting.startSeconds} onChange={e => setAudioTrackSettings(items => items.map((item, i) => i === index ? { ...item, startSeconds: e.target.value } : item))}/></label></div>
            <label className="cv-field-label">Track Volume · {Math.round(setting.volume * 100)}%<input style={field} type="range" min="0" max="2" step="0.05" value={setting.volume} onChange={e => setAudioTrackSettings(items => items.map((item, i) => i === index ? { ...item, volume: Number(e.target.value) } : item))}/></label>
          </div>;
        })}
      </div>}
      <div style={{ marginTop: 12, padding: 12, border: "1px solid #ff647155", borderRadius: 10, background: "#ff64710b" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 9, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          <input type="checkbox" checked={sceneBySceneSync} onChange={e => setSceneBySceneSync(e.target.checked)} />
          Scene တစ်ခုချင်းစီ Auto Sync
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 12, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
          <input type="checkbox" checked={precisionAudioSync} onChange={e => setPrecisionAudioSync(e.target.checked)} />
          AI Word-level Audio Sync (စကားလုံးအလိုက် အသံညှိခြင်း)
        </label>
        <p className="cv-tool-note" style={{ marginBottom: 0 }}>
          အသံဖိုင်တစ်ဖိုင်တည်း Upload လုပ်ထားပါက Whisper ရဲ့ စကားလုံးအချိန်မှတ်တမ်းနဲ့ Subtitle ကို တိုက်ဆိုင်ညှိပါမည်။ GROQ_API_KEY (Whisper) သို့မဟုတ် OPENAI_API_KEY နှင့် OPENAI_ASR_MODEL=whisper-1 လိုအပ်ပါသည်။ Gemini ASR ကို အသုံးပြုနေပါက ပုံမှန် Timing သို့ ပြန်သုံးပါမည်။ စာသားမကိုက်ညီပါက မမှန်ကန်သော Timing ကို အတင်းမသတ်မှတ်ပါ။
        </p>
        <p className="cv-tool-note" style={{ marginBottom: 0 }}>
          {sceneBySceneSync
            ? "မြန်မာဇာတ်ကြောင်းအသံကို မူလအမြန်နှုန်းအတိုင်းထားပြီး Video ကို စာကြောင်းတစ်ကြောင်းချင်းစီရဲ့ အသံကြာချိန်နဲ့ ကိုက်ညီအောင် လိုအပ်သလို အနှေး/အမြန် အလိုအလျောက် ချိန်ညှိပါမည်။ သတ်မှတ်ရာခိုင်နှုန်း ကန့်သတ်ချက်မရှိပါ။ Scene ကို ထပ်မပြပါ။ SRT/VTT မလိုပါ။ သတိပြုရန် — လက်ရှိနည်းလမ်းသည် အချိန်အလိုက်ညှိခြင်းဖြစ်ပြီး စကားအဓိပ္ပာယ်အလိုက် မြင်ကွင်းကို AI ဖြင့်ရွေးချယ်ခြင်း မပါဝင်သေးပါ။"
            : "ပုံမှန် Export ဖြစ်သည်။ စာကြောင်းတစ်ကြောင်းချင်းစီ Auto Sync လုပ်ရန် အပေါ်က ခလုတ်ကို ဖွင့်ပါ။"}
        </p>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <label className="cv-field-label" style={{ margin: 0 }}>မြန်မာဇာတ်ကြောင်းစာသား</label>
        <button type="button" style={{ ...button, background: "#267a62", opacity: proofreadBusy ? 0.65 : 1 }} disabled={proofreadBusy || !narration.trim()} onClick={async () => {
          setProofreadBusy(true); setJobMessage("မြန်မာစာ သတ်ပုံနဲ့ ဝါကျဖွဲ့စည်းပုံကို AI ဖြင့် စစ်ဆေးနေပါတယ်...");
          try {
            const response = await fetch("/api/proofread-burmese", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: narration }) });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || typeof result.correctedText !== "string" || !result.correctedText.trim()) throw new Error(result.error || "သတ်ပုံစစ်ဆေးမှု မအောင်မြင်ပါ။");
            setNarration(result.correctedText); setSubtitleCues([]);
            setJobMessage("မြန်မာစာ သတ်ပုံနှင့် ဝါကျဖွဲ့စည်းပုံ စစ်ဆေးပြီးပါပြီ။ မူရင်းစာသားအစား ပြင်ဆင်ထားသောစာသားကို ထည့်ထားပါတယ်။ Export မလုပ်မီ ပြန်ဖတ်စစ်ဆေးပါ။");
          } catch (error) { setJobMessage(error instanceof Error ? error.message : "သတ်ပုံစစ်ဆေးမှု မအောင်မြင်ပါ။"); }
          finally { setProofreadBusy(false); }
        }}>{proofreadBusy ? "စစ်ဆေးနေသည်..." : "မြန်မာစာ သတ်ပုံစစ်မည်"}</button>
      </div>
      <textarea className="cv-script-editor" value={narration} onChange={e => { setNarration(e.target.value); setSubtitleCues([]); }} placeholder="ဇာတ်ကြောင်းစာသားကို ဒီမှာထည့်ပါ။" />
      <p className="cv-tool-note">သတ်ပုံစစ်ဆေးမှုသည် အဓိပ္ပာယ်နှင့် ဇာတ်လမ်းအချက်အလက်ကို မပြောင်းဘဲ မြန်မာစာလုံးပေါင်း၊ ဝါကျဖွဲ့စည်းပုံနှင့် စာကြောင်းဆက်စပ်မှုကို ပြင်ဆင်ရန် ရည်ရွယ်ထားသည်။ ပြင်ပြီးသောစာသားကို Export မလုပ်မီ ပြန်ဖတ်စစ်ဆေးပါ။</p>
      <label className="cv-field-label">သို့မဟုတ် SRT/VTT စာသားကို ဒီမှာ ကူးထည့်ပါ (အများဆုံး ၇၀,၀၀၀ လုံး)</label>
      <textarea style={{ ...field, minHeight: 130 }} maxLength={70000} value={subtitlePasteText} onChange={e => setSubtitlePasteText(e.target.value)} placeholder="SRT/VTT စာသားကို ဒီမှာ Paste လုပ်ပါ..."/>
      <button style={{ ...button, marginTop: 8 }} type="button" onClick={() => {
        if (subtitlePasteText.length > 70000) { setJobMessage("စာသား ၇၀,၀၀၀ လုံးထက် မကျော်ရပါ။"); return; }
        const cues = parseSubtitleFile(subtitlePasteText);
        if (!cues.length) { setJobMessage("မှန်ကန်သော SRT/VTT အချိန်အမှတ်ပါ စာသားကို ကူးထည့်ပါ။"); return; }
        setSubtitleCues(cues); setNarration(cues.map(c => c.text).join(" "));
        setJobMessage(cues.length + " ခုသော Subtitle စာကြောင်းများကို Timing နှင့်အတူ ကူးထည့်ပြီးပါပြီ။");
      }} disabled={!subtitlePasteText.trim()}>Paste Subtitle ကို ထည့်မည်</button>
      <label className="cv-upload-zone cv-subtitle-upload"><Subtitles size={20}/><strong>Import TXT / SRT / VTT</strong><span>Subtitle သို့မဟုတ် Narration Script ထည့်ပါ</span><input type="file" accept=".txt,.srt,.vtt,text/plain,text/vtt,application/x-subrip" onChange={e => {
        const input = e.currentTarget;
        const chosen = input.files?.[0]; if (!chosen) return;
        setJobMessage("");
        if (chosen.size > 5 * 1024 * 1024) { setJobMessage("စာတန်းဖိုင် 5 MB ထက် မကျော်ရပါ။"); input.value = ""; return; }
        const extension = chosen.name.split(".").pop()?.toLowerCase();
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || "").replace(/^\\uFEFF/, "");
          if (extension === "txt") {
            setNarration(raw.trim()); setSubtitleCues([]);
            setJobMessage(raw.trim() ? "TXT ဖိုင် ဖတ်ယူပြီးပါပြီ။" : "TXT ဖိုင်ထဲမှာ စာသားမတွေ့ပါ။");
          } else if (extension === "srt" || extension === "vtt" || chosen.type === "text/vtt" || chosen.type === "application/x-subrip") {
            const cues = parseSubtitleFile(raw);
            if (!cues.length) {
              setSubtitleCues([]);
              setJobMessage("SRT/VTT ဖိုင်ကို ဖတ်မရပါ။ အချိန်ပုံစံပါသော မှန်ကန်သည့် Subtitle ဖိုင်ကို ရွေးပါ။");
            } else {
              setSubtitleCues(cues);
              setNarration(cues.map(c => c.text).join(" "));
              setJobMessage(cues.length + " ခုသော Subtitle စာကြောင်းများကို အချိန်အမှတ်များနှင့်အတူ ဖတ်ယူပြီးပါပြီ။");
            }
          } else {
            setJobMessage("TXT, SRT သို့မဟုတ် VTT ဖိုင်သာ ထည့်နိုင်ပါတယ်။");
          }
          input.value = "";
        };
        reader.onerror = () => { setJobMessage("ဖိုင်ကို ဖတ်မရပါ။ နောက်တစ်ကြိမ် ပြန်ရွေးပါ။"); input.value = ""; };
        reader.readAsText(chosen);
      }}/></label>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12, marginTop: 14 }}>
        <label className="cv-field-label">Individual Voice Generator<select style={field} value={individualVoice} onChange={e => setIndividualVoice(e.target.value)}><option value="my-MM-ThihaNeural">Thiha · Myanmar</option><option value="my-MM-NilarNeural">Nilar · Myanmar</option><option value="it-IT-GiuseppeMultilingualNeural">Giuseppe · Multilingual</option><option value="gemini:charon">Gemini · Charon</option><option value="elevenlabs:myvoice1">ElevenLabs · My Voice 1</option><option value="elevenlabs:myvoice2">ElevenLabs · My Voice 2</option><option value="elevenlabs:custom">ElevenLabs · Custom Voice ID</option></select></label>
        {individualVoice.startsWith("elevenlabs:") && <label className="cv-field-label">Individual Voice ID<input style={field} value={individualVoiceId} onChange={e => { const value = e.target.value.trim(); setIndividualVoiceId(value); if (individualVoice === "elevenlabs:myvoice1") setMyVoice1Id(value); if (individualVoice === "elevenlabs:myvoice2") setMyVoice2Id(value); }} placeholder="ElevenLabs Voice ID"/></label>}
        <button type="button" style={{ ...button, marginTop: 8 }} onClick={generateIndividualVoice} disabled={individualVoiceBusy || !narration.trim()}>{individualVoiceBusy ? "Generating individual voice…" : "Generate Individual Voice Audio"}</button>
        {individualVoiceMessage && <p className="cv-tool-note" role="status">{individualVoiceMessage}</p>}
        {individualVoiceAudioUrl && <div style={{ marginTop: 10 }}>
          <audio controls preload="metadata" src={individualVoiceAudioUrl} style={{ width: "100%" }}/>
          <small className="cv-tool-note">ဒီအသံကို MP4 Export မှာ အဓိက Narration အဖြစ်သုံးပါမယ်။ ရှိပြီးသား Narration Track တွေကို အစားထိုးပြီး BGM / SFX ကို ဆက်ထည့်ပါမယ်။</small>
          <button type="button" style={{ ...button, marginTop: 8, background: "#555b6b" }} onClick={() => setIndividualVoiceAudio(null)}>Remove generated audio</button>
        </div>}
        <label className="cv-field-label">MP4 Export Voice / Dual Auto Speaker<select style={field} value={voice} onChange={e => setVoice(e.target.value)}><option value="my-MM-ThihaNeural">Thiha · Myanmar</option><option value="my-MM-NilarNeural">Nilar · Myanmar</option><option value="auto:thiha-nilar">Thiha + Nilar · Myanmar (Auto Speaker Dual Voice)</option><option value="it-IT-GiuseppeMultilingualNeural">Giuseppe · Multilingual</option><option value="gemini:charon">Gemini Charon</option><option value="elevenlabs:myvoice1">ElevenLabs · My Voice 1</option><option value="elevenlabs:myvoice2">ElevenLabs · My Voice 2</option><option value="elevenlabs:custom">ElevenLabs · Custom Voice ID</option></select></label>
        <div className="cv-field-label">Auto Speaker Detection · အသံအလိုအလျောက်ခွဲခြားခြင်း
        <button style={{ ...button, marginTop: 7, width: "100%" }} type="button" onClick={detectSpeakersAutomatically} disabled={!video || speakerDetectionBusy}>
          {speakerDetectionBusy ? "အသံခွဲခြားနေသည်…" : "မူရင်းဗီဒီယိုအသံကို Auto Detect လုပ်မည်"}
        </button>
        <small style={{ color: "#999cab" }}>မူရင်း Video အသံကို AI ဖြင့် တိုက်ရိုက်စစ်ဆေးပြီး အမျိုးသားအသံကို Thiha၊ အမျိုးသမီးအသံကို Nilar အဖြစ် ခွဲပေးမည်။ SRT/VTT မလိုပါ။ မသေချာသောအသံကို Default Voice သုံးမည်။</small>
        {autoSpeakerSegments.length > 0 && <small style={{ display: "block", color: "#7bd6a5", marginTop: 6 }}>Auto Detect ပြီးပါပြီ · {autoSpeakerSegments.length} အသံအပိုင်း</small>}
      </div>
      <label className="cv-field-label">Voice Tone<select style={field} value={voiceTone} onChange={e => setVoiceTone(e.target.value)}><option value="neutral">Normal</option><option value="happy">Happy · ပျော်ရွှင်သံ</option><option value="sad">Sad · ဝမ်းနည်းသံ</option><option value="angry">Angry · ဒေါသသံ</option><option value="fearful">Fearful · ကြောက်ရွံ့သံ</option><option value="excited">Excited · စိတ်လှုပ်ရှားသံ</option><option value="surprised">Surprised · အံ့ဩသံ</option><option value="serious">Serious · လေးနက်သံ</option><option value="deep">Deep · အသံနက်</option><option value="calm">Calm · အေးဆေးသံ</option><option value="whispering">Whispering · တိုးတိုးသံ</option><option value="crying">Crying · ငိုသံ</option><option value="suspenseful">Suspenseful · သည်းထိတ်ရင်ဖိုသံ</option><option value="mysterious">Mysterious · လျှို့ဝှက်ဆန်းကြယ်သံ</option><option value="confident">Confident · ယုံကြည်မှုရှိသံ</option><option value="sarcastic">Sarcastic · သရော်သံ</option><option value="romantic">Romantic · နူးညံ့ကြင်နာသံ</option><option value="disgusted">Disgusted · ရွံရှာသံ</option><option value="urgent">Urgent · အရေးတကြီးသံ</option><option value="dramatic">Dramatic · ဇာတ်လမ်းဆန်သံ</option></select></label>
        <label className="cv-field-label">Voice Speed · {speed.toFixed(2)}×<input style={field} type="range" min="0.75" max="1.25" step="0.05" value={speed} onChange={e => setSpeed(Number(e.target.value))}/></label>
        <label className="cv-field-label">Voice Volume · {Math.round(volume * 100)}%<input style={field} type="range" min="0.5" max="1.5" step="0.05" value={volume} onChange={e => setVolume(Number(e.target.value))}/></label>
        <label className="cv-field-label">Original Movie Audio · {Math.round(sourceAudioVolume * 100)}%<input style={field} type="range" min="0" max="1" step="0.05" value={sourceAudioVolume} onChange={e => setSourceAudioVolume(Number(e.target.value))}/><small style={{ color: "#999cab" }}>Narration စကားပြောချိန်တွင် မူရင်းအသံကို အလိုအလျောက် လျှော့ပေးမည်</small></label>
      </div>
      {voice === "elevenlabs:myvoice1" && <label className="cv-field-label">My Voice 1 · ElevenLabs Voice ID<input style={field} value={myVoice1Id} onChange={e => setMyVoice1Id(e.target.value.trim())} placeholder="Enter your saved ElevenLabs Voice ID"/></label>}
      {voice === "elevenlabs:myvoice2" && <label className="cv-field-label">My Voice 2 · ElevenLabs Voice ID<input style={field} value={myVoice2Id} onChange={e => setMyVoice2Id(e.target.value.trim())} placeholder="Enter your saved ElevenLabs Voice ID"/></label>}
      {voice === "elevenlabs:custom" && <label className="cv-field-label">Custom Voice ID<input style={field} value={customVoiceId} onChange={e => setCustomVoiceId(e.target.value.trim())} placeholder="Enter ElevenLabs Voice ID"/></label>}
      <p className="cv-tool-note">{generatedCues.length} narration/subtitle cues · Voice Tone၊ Speed နဲ့ Volume ကို Export Audio Processing မှာ အသုံးပြုပါတယ်။</p>
    </section>

    <section style={panel}>
      {sectionTitle("03", "Preview Design & Output", "Preview နဲ့ Export တူညီစေရန် Video Ratio၊ Size၊ Subtitle နဲ့ Watermark")}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12 }}>
        <label className="cv-field-label">Aspect Ratio<select style={field} value={aspect} onChange={e => setAspect(e.target.value)}><option>9:16</option><option>16:9</option><option>1:1</option></select></label>
        <label className="cv-field-label">Output Size<select style={field} value={resolution} onChange={e => setResolution(e.target.value)}><option value="720">720p</option><option value="1080">1080p</option></select></label>
        <div className="cv-field-label">Subtitle Display · စာတန်းထိုး ဖွင့် / ပိတ်<div style={{ display: "flex", gap: 7, marginTop: 7 }}><button type="button" aria-pressed={subtitleEnabled} style={{ ...button, flex: 1, background: subtitleEnabled ? "#a52f40" : "#242735" }} onClick={() => setSubtitleEnabled(true)}>ON</button><button type="button" aria-pressed={!subtitleEnabled} style={{ ...button, flex: 1, background: !subtitleEnabled ? "#a52f40" : "#242735" }} onClick={() => setSubtitleEnabled(false)}>OFF</button></div></div><div className="cv-field-label">Subtitle Font · ဖောင့်ရွေးရန်<div style={{ display: "flex", gap: 7, marginTop: 7 }}><button type="button" aria-pressed={subtitleFont === "Noto Sans Myanmar"} style={{ ...button, flex: 1, background: subtitleFont === "Noto Sans Myanmar" ? "#a52f40" : "#242735" }} onClick={() => setSubtitleFont("Noto Sans Myanmar")}>Noto Sans Myanmar</button><button type="button" aria-pressed={subtitleFont === "Padauk"} style={{ ...button, flex: 1, background: subtitleFont === "Padauk" ? "#a52f40" : "#242735" }} onClick={() => setSubtitleFont("Padauk")}>Padauk</button></div><small style={{ color: "#999cab" }}>ရွေးထားသောဖောင့်ကို Preview နှင့် Export MP4 နှစ်ခုလုံးတွင် အသုံးပြုမည်။</small></div><div className="cv-field-label">Subtitle Size · {subtitleSizeLevel} · {subtitleSize}px<div style={{ display: "flex", gap: 7, marginTop: 7 }}><button type="button" aria-pressed={subtitleSizeLevel === "1L"} style={{ ...button, flex: 1, background: subtitleSizeLevel === "1L" ? "#a52f40" : "#242735" }} onClick={() => setSubtitleSizeLevel("1L")}>1L</button><button type="button" aria-pressed={subtitleSizeLevel === "2L"} style={{ ...button, flex: 1, background: subtitleSizeLevel === "2L" ? "#a52f40" : "#242735" }} onClick={() => setSubtitleSizeLevel("2L")}>2L</button></div><div style={{ display: "flex", gap: 7, marginTop: 7 }}><button type="button" style={{ ...button, flex: 1, background: subtitleSize === 18 ? "#a52f40" : "#242735" }} onClick={() => setSubtitleSize(18)}>Small</button><button type="button" style={{ ...button, flex: 1, background: subtitleSize === 22 ? "#a52f40" : "#242735" }} onClick={() => setSubtitleSize(22)}>Medium</button><button type="button" style={{ ...button, flex: 1, background: subtitleSize === 28 ? "#a52f40" : "#242735" }} onClick={() => setSubtitleSize(28)}>Large</button></div><input aria-label="Custom subtitle size" style={{ ...field, marginTop: 7 }} type="range" min="14" max="42" value={subtitleSize} onChange={e => setSubtitleSize(Number(e.target.value))}/><small style={{ color: "#999cab" }}>2L သည် ရွေးထားသော Font Size ကို ၁.၅ ဆ ချဲ့ပေးမည်။</small></div>
        <div className="cv-field-label">Subtitle Vertical Position · အောက်ခြေမှ {subtitleY}%
          <input aria-label="Subtitle vertical position" style={{ ...field, touchAction: "pan-x" }} type="range" min="2" max="40" value={subtitleY} onChange={e => setSubtitleY(Number(e.target.value))}/>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 7 }}>{[5,8,12,18,25,32].map(value => <button key={value} type="button" style={{ ...button, minHeight: 32, padding: "6px 10px", background: subtitleY === value ? "#a52f40" : "#242735" }} onClick={() => setSubtitleY(value)}>{value}%</button>)}</div>
        </div>
        <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 12, padding: 12, border: "1px solid #ffffff20", borderRadius: 10, background: "#090b12" }}>
          <label className="cv-field-label">စာသားအရောင်<input aria-label="Subtitle text color" style={{ ...field, padding: 4, height: 42 }} type="color" value={subtitleColor} onChange={e => setSubtitleColor(e.target.value)}/></label>
          <label className="cv-field-label">Outline အရောင်<input aria-label="Subtitle outline color" style={{ ...field, padding: 4, height: 42 }} type="color" value={subtitleOutlineColor} onChange={e => setSubtitleOutlineColor(e.target.value)}/></label>
          <label className="cv-field-label">Outline အထူ · {subtitleOutlineWidth}px<input aria-label="Subtitle outline width" style={field} type="range" min="0" max="6" step="0.5" value={subtitleOutlineWidth} onChange={e => setSubtitleOutlineWidth(Number(e.target.value))}/></label>
          <label className="cv-field-label">Shadow · {subtitleShadow}px<input aria-label="Subtitle shadow" style={field} type="range" min="0" max="6" step="1" value={subtitleShadow} onChange={e => setSubtitleShadow(Number(e.target.value))}/></label>
          <label className="cv-field-label">စာလုံးအထူ<select style={field} value={subtitleBold ? "bold" : "normal"} onChange={e => setSubtitleBold(e.target.value === "bold")}><option value="bold">Bold</option><option value="normal">Normal</option></select></label>
          <label className="cv-field-label" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8 }}><input type="checkbox" checked={subtitleBackgroundEnabled} onChange={e => setSubtitleBackgroundEnabled(e.target.checked)}/> နောက်ခံဖွင့်မည်</label>
          <label className="cv-field-label">နောက်ခံအရောင်<input aria-label="Subtitle background color" style={{ ...field, padding: 4, height: 42 }} type="color" value={subtitleBackgroundColor} onChange={e => setSubtitleBackgroundColor(e.target.value)}/></label>
          <label className="cv-field-label">နောက်ခံအလင်းပိတ်နှုန်း · {subtitleBackgroundOpacity}%<input aria-label="Subtitle background opacity" style={field} type="range" min="0" max="100" value={subtitleBackgroundOpacity} onChange={e => setSubtitleBackgroundOpacity(Number(e.target.value))}/></label>
        </div>
      </div>
      <label className="cv-upload-zone cv-subtitle-upload"><ImageIcon size={20}/><strong>{logoFile?.name || "Upload channel logo"}</strong><span>PNG / JPG / WebP · Export မှာပါဝင်မည့် Logo</span><input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" onChange={e => setLogoFile(e.target.files?.[0] || null)}/></label>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12, marginTop: 10 }}>
        <label className="cv-field-label">Logo Width · {logoWidth}%<input style={field} type="range" min="5" max="60" value={logoWidth} onChange={e => setLogoWidth(Number(e.target.value))}/></label>
        <label className="cv-field-label">Logo X · {logoX}%<input style={field} type="range" min="3" max="97" value={logoX} onChange={e => setLogoX(Number(e.target.value))}/></label>
        <label className="cv-field-label">Logo Y · {logoY}%<input style={field} type="range" min="3" max="97" value={logoY} onChange={e => setLogoY(Number(e.target.value))}/></label>
      </div>
      <div style={{ marginTop: 18, padding: 14, border: "1px solid #ffffff24", borderRadius: 12 }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}><strong>Blur Box / Mask</strong><button type="button" style={button} onClick={() => setBlurMasks(items => items.length >= 8 ? items : [...items, { id: crypto.randomUUID(), x: 35, y: 35, width: 25, height: 18 }])} disabled={blurMasks.length >= 8}><Plus size={14}/> Add Mask</button></div><p className="cv-tool-note">Preview ထဲက Mask ကို လက်နဲ့ဆွဲပြီး နေရာရွှေ့နိုင်ပါတယ်။ ညာဘက်အောက်ထောင့်ကို ဆွဲပြီး အရွယ်အစားချိန်နိုင်ပါတယ်။ Export မှာလည်း တူညီတဲ့နေရာနဲ့ အရွယ်အစားကို အသုံးပြုမယ်။</p>{blurMasks.map((mask, index) => <div key={mask.id} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(100px,1fr))", gap: 8, alignItems: "end", marginTop: 10 }}><strong style={{ fontSize: 11 }}>Mask {index + 1}</strong>{(["x","y","width","height"] as const).map(key => <label className="cv-field-label" key={key}>{key.toUpperCase()} · {mask[key]}%<input style={field} type="number" min={key === "width" || key === "height" ? 3 : 0} max="100" value={mask[key]} onChange={e => setBlurMasks(items => items.map(item => item.id === mask.id ? { ...item, [key]: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } : item))}/></label>)}<button type="button" style={{ ...button, background: "#66313a" }} onClick={() => setBlurMasks(items => items.filter(item => item.id !== mask.id))}><Trash2 size={14}/> Remove</button></div>)}</div>
      <label className="cv-field-label">Watermark Text</label><input style={field} value={watermark} onChange={e => setWatermark(e.target.value)} placeholder="ကိုယ့် Channel နာမည် ထည့်နိုင်ပါတယ်"/>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12, marginTop: 10 }}>
        <label className="cv-field-label">Watermark Size · {watermarkSize}<input style={field} type="range" min="10" max="48" value={watermarkSize} onChange={e => setWatermarkSize(Number(e.target.value))}/></label>
        <label className="cv-field-label">Watermark X · {watermarkX}%<input style={field} type="range" min="3" max="97" value={watermarkX} onChange={e => setWatermarkX(Number(e.target.value))}/></label>
        <label className="cv-field-label">Watermark Y · {watermarkY}%<input style={field} type="range" min="3" max="97" value={watermarkY} onChange={e => setWatermarkY(Number(e.target.value))}/></label>
      </div>
    </section>

    <section style={panel}>
      {sectionTitle("04", "All Voice Over", "ရွေးချယ်ထားသော Voice များ၊ Audio Tracks၊ Logo နဲ့ Subtitle ကို MP4 တစ်ဖိုင်တည်းထုတ်ပါ")}
      <button style={button} onClick={exportProject} disabled={!video || !narration.trim() || jobStatus === "processing" || jobStatus === "starting"}><Scissors size={15}/>{jobStatus === "processing" || jobStatus === "starting" ? "Rendering…" : "Export final recap MP4"}</button>
      {exported && <div ref={exportedPreviewRef} style={{ marginTop: 18, padding: 14, border: "1px solid #55c98a66", borderRadius: 12, background: "#102018" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          <div><strong style={{ display: "block", fontSize: 13 }}>Export ပြီးသား Video · Live Preview</strong><span style={{ color: "#aab7ad", fontSize: 11 }}>{exported.filename} · {timeLabel(exported.duration)}</span></div>
          <span style={{ color: "#75d9a0", fontSize: 11, fontWeight: 700 }}>READY TO PLAY</span>
        </div>
        <video key={exported.url} src={exported.url} controls playsInline preload="metadata" style={{ display: "block", width: "100%", maxWidth: 560, maxHeight: "75vh", aspectRatio: aspect.replace(":", "/"), objectFit: "contain", background: "#000", borderRadius: 10, margin: "0 auto" }} />
        <p className="cv-tool-note" style={{ marginBottom: 0 }}>Export ပြီးတာနဲ့ ဒီနေရာမှာ Video အစစ်ကို အလိုအလျောက်ပြပေးပါမယ်။ Download မလုပ်ဘဲ Play/Pause၊ Seek နဲ့ Volume ကို ဒီနေရာမှာပဲ ထိန်းချုပ်နိုင်ပါတယ်။</p>
      </div>}

      {(jobStatus === "processing" || jobStatus === "starting") && <div className="cv-transfer-progress"><div><span><span className="cv-spinner"/> FFmpeg Render</span><strong>{jobProgress}%</strong></div><progress max="100" value={jobProgress}/></div>}
      {jobMessage && <p className="cv-import-message" role="status">{jobMessage}</p>}
      {exported && <a className="cv-button cv-button--secondary cv-timeline-download" href={exported.url} download={exported.filename}><Download size={16}/> Download MP4 · {(exported.size / 1048576).toFixed(1)} MB</a>}
      {subtitleFile && <a className="cv-button cv-button--secondary cv-timeline-download" href={subtitleFile.url} download={subtitleFile.filename}><Subtitles size={16}/> Download speech-synced SRT · {(subtitleFile.size / 1024).toFixed(1)} KB</a>}
      <p className="cv-tool-note"><WandSparkles size={12} style={{ display: "inline", verticalAlign: "middle" }}/> Export မလုပ်မီ Preview၊ စာတန်းနဲ့ Setting များကို စစ်ဆေးပါ။ လက်ရှိ Export တွင် မူရင်းဗီဒီယိုအသံကို ပိတ်ထားပြီး သီးခြား BGM/SFX ဖိုင်များကို ထည့်သွင်းနိုင်ပါသည်။ Automatic audio ducking၊ video transitions နဲ့ keyframe pan/zoom တို့ကို မထောက်ပံ့သေးပါ။</p>
    </section>
    <Link className="cv-back" to="/studio">← Back to Recap Studio</Link>
  </div>;
}