"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronRight, Clock3, Captions, Download,
  FileText, FileVideo2, Film, Info, Layers, Loader2, Maximize2, PencilLine, Play, Search,
  RefreshCw, Scissors, Settings2, Smartphone, Sparkles, Square, Trash2, Upload, Volume2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { captionStyles, clipDurationRanges, clipInstructionsMaxLength, clipRatios, type CaptionStyle, type ClipDurationRange, type ClipRatio } from "@/lib/clipping/options";
import { readAIPreferences } from "@/lib/ai-preferences";

type Job = {
  id: string;
  source_name: string;
  status: "uploading" | "queued" | "processing" | "completed" | "failed" | string;
  stage: string;
  progress: number;
  error?: string | null;
  outputs: { title: string; duration: number; start?: number | null; end?: number | null; confidence?: string | null; url: string }[];
  source_preview_url?: string;
  source_duration?: number | null;
  transcript?: { start: number; end: number; text: string }[];
  insights?: { summary: string; key_topics: string[] } | null;
  requested_clips?: number;
  ratio?: ClipRatio;
  duration_range?: ClipDurationRange;
  caption_style?: CaptionStyle;
};

type FlowStep = "upload" | "configure" | "generate";

const ratioItems: { value: ClipRatio; label: string; detail: string; icon: typeof Smartphone }[] = [
  { value: "9:16", label: "9:16", detail: "Shorts / Reels", icon: Smartphone },
  { value: "1:1", label: "1:1", detail: "Social Post", icon: Square },
  { value: "16:9", label: "16:9", detail: "Landscape", icon: Maximize2 },
];

const captionItems: { value: CaptionStyle; label: string; sample: string; detail: string }[] = [
  { value: "auto", label: "Auto Captions", sample: "Aa", detail: "Bold and readable" },
  { value: "minimal", label: "Minimal", sample: "Aa", detail: "Clean and quiet" },
  { value: "bold", label: "Bold", sample: "Aa", detail: "High contrast" },
  { value: "classic", label: "Classic", sample: "Aa", detail: "Traditional subtitles" },
];

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 * 1024 ? `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uploadContentType(file: File) {
  if (["video/mp4", "video/quicktime", "video/webm"].includes(file.type)) return file.type;
  const extension = file.name.toLowerCase().split(".").pop();
  return extension === "webm" ? "video/webm" : extension === "mov" ? "video/quicktime" : "video/mp4";
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.floor(seconds % 60);
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function durationLabel(value: ClipDurationRange) {
  const [min, max] = value.split("-");
  return `${min} – ${max} seconds`;
}

function Stepper({ step }: { step: FlowStep }) {
  const currentIndex = step === "upload" ? 0 : step === "configure" ? 1 : 2;
  const steps = ["Add Video", "Configure", "Generate"];
  return <ol className="clip-stepper" aria-label="Clipping project progress">
    {steps.map((label, index) => <li className={`clip-step${index < currentIndex ? " is-complete" : index === currentIndex ? " is-current" : ""}`} key={label} aria-current={index === currentIndex ? "step" : undefined}>
      <span className="clip-step-marker">{index < currentIndex ? <Check size={18} /> : index + 1}</span>
      <span className="clip-step-label">{label}</span>
    </li>)}
  </ol>;
}

function LocalVideoPreview({ file }: { file: File }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const [duration, setDuration] = useState<number | null>(null);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <div className="clip-video-frame">
    <video src={url} controls playsInline preload="metadata" onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)} />
    <div className="clip-preview-hint"><Play size={14} fill="currentColor" /><span>Preview your source video</span><Volume2 size={15} /></div>
    <div className="clip-file-row"><span className="clip-file-icon"><FileVideo2 size={19} /></span><span className="clip-file-copy"><strong title={file.name}>{file.name}</strong><small>{duration === null ? "Video" : formatTime(duration)} <i /> {formatBytes(file.size)}</small></span></div>
  </div>;
}

function UploadStep({ file, setFile, dragging, setDragging, onContinue, active, disabled, available, inputRef }: {
  file: File | null; setFile: (file: File | null) => void; dragging: boolean;
  setDragging: (value: boolean) => void; onContinue: () => void; active: boolean;
  disabled: boolean; available: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [error, setError] = useState("");
  function acceptFile(candidate?: File) {
    if (!candidate) return;
    if (!candidate.type.startsWith("video/")) { setError("Choose a video file in MP4, MOV, or WebM format."); return; }
    if (!candidate.size || candidate.size > 524288000) { setError("Choose a video under 500 MB."); return; }
    setFile(candidate);
    setError("");
  }
  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (!disabled) acceptFile(event.dataTransfer.files[0]);
  }
  return <div className="clip-upload-layout">
    <Card className="clip-upload-card">
      <CardContent className="clip-upload-card-content">
        {active && <Alert className="clip-flow-alert"><AlertDescription>Clipping is preparing or processing a video. You can start another project when it is finished.</AlertDescription></Alert>}
        {!available && <Alert variant="destructive" className="clip-flow-alert"><AlertDescription>Clipping is temporarily unavailable. Please try again later.</AlertDescription></Alert>}
        <input ref={inputRef} id="clip-video" type="file" accept="video/mp4,video/quicktime,video/webm,video/*" className="sr-only" tabIndex={-1} disabled={disabled} onChange={(event) => acceptFile(event.target.files?.[0])} />
        <div className={`clip-dropzone${dragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
          onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
          onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <span className="clip-drop-icon">{file ? <Film size={30} /> : <Upload size={30} />}</span>
          <strong>{file ? "Video ready to configure" : "Upload or Add Your Video"}</strong>
          <span>{file ? file.name : "Drag and drop a file here, or browse your device."}</span>
          <small>{file ? `${formatBytes(file.size)} · Click to replace` : "MP4, MOV, or WebM · Maximum 500 MB"}</small>
          <Button type="button" className="clip-flow-primary" disabled={disabled} onClick={(event) => { event.stopPropagation(); inputRef.current?.click(); }}><Upload size={17} /> {file ? "Replace Video" : "Upload Video"}</Button>
        </div>
        {error && <Alert variant="destructive" className="clip-flow-alert"><AlertDescription>{error}</AlertDescription></Alert>}
        {file && <div className="clip-upload-selection"><span><FileVideo2 size={18} /><strong>{file.name}</strong><small>{formatBytes(file.size)}</small></span><Button type="button" variant="ghost" size="icon-sm" aria-label="Remove selected video" onClick={() => { setFile(null); setError(""); if (inputRef.current) inputRef.current.value = ""; }}><Trash2 size={17} /></Button></div>}
        <p className="clip-privacy-note"><Info size={15} /> Your video is uploaded securely and only used to create your clips.</p>
      </CardContent>
    </Card>
    <Card className="clip-how-card">
      <CardHeader><CardTitle>How it works</CardTitle><CardDescription>From long-form video to shareable moments.</CardDescription></CardHeader>
      <CardContent className="clip-how-list">
        <HowStep icon={Upload} title="Add your video" detail="Upload a podcast, interview, or talking video." />
        <HowStep icon={Settings2} title="Set your preferences" detail="Choose the format, clip length, and caption style." />
        <HowStep icon={Sparkles} title="Get captioned clips" detail="AI finds strong moments and prepares clips for sharing." />
        <div className="clip-credit-note"><Layers size={16} /> Each clipping project uses 100 credits.</div>
      </CardContent>
    </Card>
    <div className="clip-flow-footer"><span className="clip-footer-hint">{file ? "Your video is ready for the next step." : "Start by choosing a video file."}</span><Button className="clip-flow-primary" disabled={!file || disabled} onClick={onContinue}>Continue <ArrowRight size={18} /></Button></div>
  </div>;
}

function HowStep({ icon: Icon, title, detail }: { icon: LucideIcon; title: string; detail: string }) {
  return <div className="clip-how-step"><span className="clip-how-icon"><Icon size={18} /></span><span><strong>{title}</strong><small>{detail}</small></span></div>;
}

function RatioSelector({ value, onChange }: { value: ClipRatio; onChange: (value: ClipRatio) => void }) {
  return <Card className="clip-option-card">
    <CardHeader className="clip-option-header"><CardTitle><Smartphone size={18} /> Aspect Ratio</CardTitle></CardHeader>
    <CardContent>
      <div role="radiogroup" aria-label="Output aspect ratio" className="clip-radio-row clip-ratio-row">
        {ratioItems.map(({ value: ratio, label, detail, icon: Icon }, index) => <button type="button" role="radio" aria-checked={value === ratio} tabIndex={value === ratio ? 0 : -1} id={`clip-ratio-${ratio}`} className={`clip-choice-card clip-ratio-choice${value === ratio ? " is-selected" : ""}`} key={ratio} onClick={() => onChange(ratio)} onKeyDown={(event) => moveRadio(event, clipRatios, index, "clip-ratio", onChange)}>
          <Icon size={22} /><strong>{label}</strong><small>{detail}</small>
        </button>)}
      </div>
    </CardContent>
  </Card>;
}

function CaptionSelector({ value, onChange }: { value: CaptionStyle; onChange: (value: CaptionStyle) => void }) {
  return <Card className="clip-option-card">
    <CardHeader className="clip-option-header"><CardTitle><Captions size={18} /> Caption Style</CardTitle><CardDescription>Captions are included and burned into every clip.</CardDescription></CardHeader>
    <CardContent>
      <div role="radiogroup" aria-label="Caption style" className="clip-radio-row clip-caption-row">
        {captionItems.map((item, index) => <button type="button" role="radio" aria-checked={value === item.value} tabIndex={value === item.value ? 0 : -1} id={`clip-caption-${item.value}`} className={`clip-choice-card clip-caption-choice is-${item.value}${value === item.value ? " is-selected" : ""}`} key={item.value} title={item.detail} onClick={() => onChange(item.value)} onKeyDown={(event) => moveRadio(event, captionStyles, index, "clip-caption", onChange)}>
          <span className="clip-caption-sample">{item.sample}</span><strong>{item.label}</strong>
        </button>)}
      </div>
    </CardContent>
  </Card>;
}

function moveRadio<T extends string>(event: KeyboardEvent<HTMLButtonElement>, values: readonly T[], index: number, idPrefix: string, onChange: (value: T) => void) {
  const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
  if (!direction) return;
  event.preventDefault();
  const next = values[(index + direction + values.length) % values.length];
  onChange(next);
  document.getElementById(`${idPrefix}-${next}`)?.focus();
}

function ConfigureStep({ file, ratio, setRatio, count, setCount, durationRange, setDurationRange, captionStyle, setCaptionStyle, instructions, setInstructions, onBack, onGenerate, busy, error }: {
  file: File; ratio: ClipRatio; setRatio: (value: ClipRatio) => void; count: string; setCount: (value: string) => void;
  durationRange: ClipDurationRange; setDurationRange: (value: ClipDurationRange) => void;
  captionStyle: CaptionStyle; setCaptionStyle: (value: CaptionStyle) => void; instructions: string;
  setInstructions: (value: string) => void; onBack: () => void; onGenerate: () => void; busy: boolean; error: string;
}) {
  return <div className="clip-config-layout">
    <LocalVideoPreview file={file} />
    <div className="clip-config-options">
      <RatioSelector value={ratio} onChange={setRatio} />
      <div className="clip-select-row">
        <Card className="clip-option-card"><CardHeader className="clip-option-header"><CardTitle><Clock3 size={18} /> Clip Duration</CardTitle></CardHeader><CardContent>
          <Select value={durationRange} onValueChange={(value) => { if (clipDurationRanges.includes(value as ClipDurationRange)) setDurationRange(value as ClipDurationRange); }}>
            <SelectTrigger className="clip-select-trigger" aria-label="Clip duration"><SelectValue /></SelectTrigger>
            <SelectContent>{clipDurationRanges.map((range) => <SelectItem key={range} value={range}>{durationLabel(range)}</SelectItem>)}</SelectContent>
          </Select>
        </CardContent></Card>
        <Card className="clip-option-card"><CardHeader className="clip-option-header"><CardTitle><Layers size={18} /> Number of Clips</CardTitle></CardHeader><CardContent>
          <Select value={count} onValueChange={(value) => { if (value) setCount(value); }}>
            <SelectTrigger className="clip-select-trigger" aria-label="Number of clips"><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 2, 3, 5, 10].map((number) => <SelectItem key={number} value={String(number)}>{number} {number === 1 ? "clip" : "clips"}</SelectItem>)}</SelectContent>
          </Select>
        </CardContent></Card>
      </div>
      <CaptionSelector value={captionStyle} onChange={setCaptionStyle} />
      <Card className="clip-option-card clip-instructions-card"><CardHeader className="clip-option-header"><CardTitle><PencilLine size={18} /> AI Instructions <span>(Optional)</span></CardTitle></CardHeader><CardContent>
        <Textarea value={instructions} maxLength={clipInstructionsMaxLength} onChange={(event) => setInstructions(event.target.value)} placeholder="e.g., Focus on key takeaways, interesting moments, or strong hooks..." aria-label="Optional AI instructions" className="clip-instructions-input" />
        <span className="clip-character-count">{instructions.length} / {clipInstructionsMaxLength}</span>
      </CardContent></Card>
      {error && <Alert variant="destructive" className="clip-flow-alert"><AlertDescription>{error}</AlertDescription></Alert>}
    </div>
    <div className="clip-flow-footer">
      <Button type="button" variant="outline" className="clip-flow-back" onClick={onBack} disabled={busy}><ArrowLeft size={18} /> Back</Button>
      <span className="clip-footer-hint">100 credits · {count} {Number(count) === 1 ? "clip" : "clips"} · {ratio}</span>
      <Button type="button" className="clip-flow-primary" onClick={onGenerate} disabled={busy}>{busy ? <><Loader2 className="animate-spin" size={17} /> Starting project…</> : <>Generate Clips <ArrowRight size={18} /></>}</Button>
    </div>
  </div>;
}

function GenerationStep({ job, file, uploadProgress, onBack, onRetryDelivery }: { job: Job | null; file: File | null; uploadProgress: number; onBack: () => void; onRetryDelivery: (id: string) => void }) {
  const completed = job?.status === "completed";
  const failed = job?.status === "failed";
  const uploading = job?.status === "uploading";
  const processing = job?.status === "processing";
  const queued = job?.status === "queued";
  const stageLabel = uploading ? "Uploading your video" : queued ? "Waiting for the worker to start" : failed ? "Processing could not finish" : completed ? "Your clips are ready" : job?.stage || "Preparing your project";
  const percent = uploading ? uploadProgress : completed ? 100 : job?.progress || 5;
  return <div className="clip-generating-layout">
    <Card className="clip-generation-card">
      <div className="clip-generation-source">
        {file ? <LocalVideoPreview file={file} /> : <div className="clip-source-placeholder"><FileVideo2 size={27} /><strong>{job?.source_name || "Your video"}</strong><small>{job?.requested_clips || "Selected"} clips · {job?.ratio || "Video"}</small></div>}
      </div>
      <div className="clip-generation-details">
        <div className="clip-progress-heading"><span><h2>{completed ? "Your clips are ready" : failed ? "We hit a problem" : "Processing Progress"}</h2><p>{completed ? "Your captioned clips are ready to preview and download." : failed ? (job?.error || "We couldn't finish processing this video.") : "AI is analyzing your video and preparing your clips."}</p></span>
          {job && <Badge variant={completed ? "secondary" : failed ? "destructive" : "outline"} className="clip-status-badge">{completed ? <CheckCircle2 size={14} /> : failed ? null : <Loader2 size={14} className="animate-spin" />}{job.status}</Badge>}
        </div>
        <div className={`clip-progress-track${processing || queued ? " is-active" : ""}`}><Progress value={processing || queued ? null : percent} aria-label="Clipping project progress" aria-valuetext={processing || queued ? stageLabel : `${percent}%`} /></div>
        <div className="clip-progress-label"><span>{stageLabel}</span><strong>{uploading ? `${uploadProgress}%` : completed ? "100%" : processing ? "In progress" : `${percent}%`}</strong></div>
        <div className="clip-process-list">
          <ProcessRow done={!uploading && !!job && !failed} active={uploading} label="Upload video" detail={uploading ? "Sending your file securely" : "Video uploaded securely"} />
          <ProcessRow done={completed} active={processing} label="Find the best moments" detail={processing ? job?.stage || "AI is reviewing your video" : queued ? "Waiting in queue" : completed ? "Highlights selected" : "Waiting for upload"} />
          <ProcessRow done={completed} active={false} label="Create and caption clips" detail={completed ? `${job?.outputs.length || 0} clips rendered` : "Captions and video are rendered together"} />
        </div>
        {job?.stage === "Queue delivery pending" && <Button variant="outline" onClick={() => onRetryDelivery(job.id)}><RefreshCw size={16} /> Retry job delivery</Button>}
        {completed && job.outputs.length > 0 && <div className="clip-output-grid">{job.outputs.map((output, index) => <article className="clip-output-card" key={output.url}><video src={output.url} controls preload="metadata" playsInline /><div><strong>{output.title || `Clip ${index + 1}`}</strong><span>{formatTime(output.duration)} · Captions included</span><a href={output.url} download className="clip-download-link">Download clip <ArrowRight size={15} /></a></div></article>)}</div>}
        {failed && <Button className="clip-flow-primary" onClick={onBack}><ArrowLeft size={16} /> Back to settings</Button>}
      </div>
    </Card>
    <div className="clip-leave-note"><Info size={18} /><span>{completed ? "Your clips are saved in this workspace." : "You can leave this page. We’ll keep checking for your results when you return."}</span></div>
  </div>;
}

type ResultTab = "clips" | "transcription" | "insights";

function ResultsStep({ job }: { job: Job }) {
  const [tab, setTab] = useState<ResultTab>("clips");
  const [selected, setSelected] = useState<Set<number>>(() => new Set(job.outputs.slice(0, 3).map((_, index) => index)));
  const [activeClip, setActiveClip] = useState(0);
  const [previewMode, setPreviewMode] = useState<"source" | "clip">("clip");
  const [query, setQuery] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const [sourceDuration, setSourceDuration] = useState(job.source_duration || 0);
  const [previewDuration, setPreviewDuration] = useState(job.source_duration || 0);
  const [currentTime, setCurrentTime] = useState(0);
  const [previewError, setPreviewError] = useState(false);
  const [sourceSeekTarget, setSourceSeekTarget] = useState<number | null>(null);
  const clips = job.outputs;
  const active = clips[activeClip];
  const duration = previewMode === "clip" ? (previewDuration || active?.duration || 0) : (sourceDuration || previewDuration);
  const transcript = job.transcript || [];
  const transcriptRows = useMemo(() => {
    const rows: { start: number; end: number; text: string }[] = [];
    for (const word of transcript) {
      const last = rows[rows.length - 1];
      if (!last || word.start - last.end > 1.25 || word.end - last.start > 7) rows.push({ start: word.start, end: word.end, text: word.text.trim() });
      else { last.end = word.end; last.text += ` ${word.text.trim()}`; }
    }
    const term = query.trim().toLowerCase();
    return term ? rows.filter((row) => row.text.toLowerCase().includes(term)) : rows;
  }, [transcript, query]);

  function seekTo(seconds: number, shouldPlay = true) {
    if (!video.current || !Number.isFinite(seconds)) return;
    video.current.currentTime = seconds;
    if (shouldPlay) void video.current.play().catch(() => {});
  }

  function previewSourceMoment(index: number) {
    setSourceSeekTarget(null);
    setActiveClip(index);
    setPreviewMode("source");
  }

  function previewTranscriptMoment(seconds: number) {
    setSourceSeekTarget(seconds);
    setPreviewMode("source");
    if (video.current && previewMode === "source" && video.current.readyState >= 1) {
      video.current.currentTime = seconds;
      setCurrentTime(seconds);
      setSourceSeekTarget(null);
    }
  }

  function playGeneratedClip(index: number) {
    setActiveClip(index);
    setPreviewMode("clip");
  }

  useEffect(() => {
    const player = video.current;
    if (!player || player.readyState < 1) return;
    const start = previewMode === "clip" ? 0 : (sourceSeekTarget ?? active?.start ?? 0);
    player.currentTime = start;
    setCurrentTime(start);
    if (previewMode === "clip") void player.play().catch(() => {});
    else if (sourceSeekTarget !== null) setSourceSeekTarget(null);
  }, [active?.url, active?.start, previewMode, sourceSeekTarget]);

  function toggleSelected(index: number) {
    setSelected((previous) => {
      const next = new Set(previous);
      next.has(index) ? next.delete(index) : next.add(index);
      return next;
    });
  }

  function exportSelected() {
    [...selected].sort((a, b) => a - b).forEach((index, order) => {
      const clip = clips[index];
      if (!clip) return;
      window.setTimeout(() => {
        const anchor = document.createElement("a");
        anchor.href = clip.url;
        anchor.download = `${clip.title.replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "") || `clip-${index + 1}`}.mp4`;
        anchor.rel = "noreferrer";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }, order * 250);
    });
  }

  function downloadTranscript() {
    const content = transcriptRows.map((row) => `[${formatTime(row.start)} - ${formatTime(row.end)}] ${row.text}`).join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `${job.source_name.replace(/\.[^.]+$/, "") || "transcript"}.txt`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  const wordCount = transcript.reduce((sum, row) => sum + row.text.split(/\s+/).filter(Boolean).length, 0);
  const topics = job.insights?.key_topics || [];
  const coverage = sourceDuration > 0 ? Math.min(100, Math.round(clips.reduce((sum, clip) => sum + clip.duration, 0) / sourceDuration * 100)) : null;

  return <div className="clip-results-page">
    <header className="clip-results-heading">
      <div className="clip-results-title"><CheckCircle2 size={38} fill="#50d34f" stroke="#111" /><span><h1>Clips are Ready!</h1><p>We generated {clips.length} short {clips.length === 1 ? "clip" : "clips"} from your video using AI.</p></span></div>
      <div className="clip-results-actions"><Button variant="outline" disabled title="Timeline editing is coming soon"><Clock3 size={17} /> Edit in Timeline <small>(Soon)</small></Button><Button className="clip-flow-primary" disabled={!selected.size} onClick={exportSelected}><Download size={17} /> Export Selected ({selected.size})</Button></div>
    </header>
    <div className="clip-results-grid">
      <Card className="clip-results-player-card">
        <div className="clip-results-player-wrap">
          {(previewMode === "clip" ? active?.url : job.source_preview_url) ? <video key={previewMode === "clip" ? active?.url : job.source_preview_url} ref={video} src={previewMode === "clip" ? active?.url : job.source_preview_url} controls playsInline autoPlay={previewMode === "clip"} preload="metadata" onLoadedMetadata={(event) => { setPreviewError(false); const loadedDuration = event.currentTarget.duration || 0; setPreviewDuration(loadedDuration); if (previewMode === "source") { setSourceDuration(loadedDuration); const sourcePosition = sourceSeekTarget ?? active?.start ?? 0; event.currentTarget.currentTime = sourcePosition; setCurrentTime(sourcePosition); if (sourceSeekTarget !== null) setSourceSeekTarget(null); } else { event.currentTarget.currentTime = 0; setCurrentTime(0); void event.currentTarget.play().catch(() => {}); } }} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onError={() => setPreviewError(true)} /> : <div className="clip-source-placeholder"><FileVideo2 size={28} /><strong>{job.source_name}</strong><small>Source preview unavailable</small></div>}
          {previewError && <div className="clip-video-error"><strong>Video preview couldn’t load</strong><span>The file may use a codec this browser can’t play.</span>{(previewMode === "clip" ? active?.url : job.source_preview_url) && <a href={previewMode === "clip" ? active?.url : job.source_preview_url} target="_blank" rel="noreferrer">Open video file</a>}</div>}
          {active && <div className="clip-results-title-overlay"><strong>{active.title}</strong><small>{previewMode === "clip" ? "Generated clip preview" : `${formatTime(active.start || 0)} – ${formatTime(active.end || (active.start || 0) + active.duration)}`}</small></div>}
        </div>
        <div className="clip-results-file"><span className="clip-file-icon"><FileVideo2 size={18} /></span><span className="clip-file-copy"><strong title={previewMode === "clip" ? active?.title : job.source_name}>{previewMode === "clip" ? active?.title : job.source_name}</strong><small>{previewMode === "clip" ? `${formatTime(active?.duration || previewDuration)} · Generated clip` : `${sourceDuration ? formatTime(sourceDuration) : "Duration unavailable"} · Original video`}</small></span></div>
        {active && <div className="clip-results-timeline"><input aria-label="Video timeline" type="range" min="0" max={duration || 1} value={Math.min(duration || 0, currentTime)} onChange={(event) => seekTo(Number(event.target.value), false)} style={{ "--timeline-progress": `${duration ? (currentTime / duration) * 100 : 0}%` } as CSSProperties & { "--timeline-progress": string }} /><div><button type="button" aria-label="Play selected clip" onClick={() => seekTo(previewMode === "clip" ? 0 : active.start || 0)}><Play size={16} fill="currentColor" /></button><span>{formatTime(currentTime)} / {formatTime(duration)}</span><span className="clip-results-timeline-spacer" /><span>{job.ratio || "16:9"}</span></div></div>}
      </Card>
      <Card className="clip-results-panel">
        <div className="clip-results-tabs" role="tablist" aria-label="Clip results">
          {([ ["clips", `Clips (${clips.length})`, Scissors], ["transcription", "Transcription", Captions], ["insights", "Insights", Sparkles] ] as const).map(([value, label, Icon]) => <button key={value} role="tab" aria-selected={tab === value} className={tab === value ? "is-active" : ""} onClick={() => setTab(value)}><Icon size={15} />{label}</button>)}
        </div>
        {tab === "clips" && <div className="clip-result-list">
          {clips.map((clip, index) => <article className={`clip-result-row${activeClip === index ? " is-active" : ""}`} key={clip.url}>
            <input type="checkbox" aria-label={`Select ${clip.title}`} checked={selected.has(index)} onChange={() => toggleSelected(index)} />
            <button type="button" className="clip-result-thumb" aria-label={`Play generated clip ${clip.title}`} onClick={() => playGeneratedClip(index)}><video src={clip.url} preload="metadata" muted playsInline onLoadedMetadata={(event) => { event.currentTarget.currentTime = Math.min(.1, clip.duration / 2); }} /><span>{formatTime(clip.duration)}</span></button>
            <button type="button" className="clip-result-info" onClick={() => previewSourceMoment(index)}><strong>{clip.title}</strong><span>{formatTime(clip.start || 0)} – {formatTime(clip.end || (clip.start || 0) + clip.duration)} <em className={`clip-confidence is-${(clip.confidence || "medium").toLowerCase()}`}>{clip.confidence || "Ready"}</em></span></button>
            <button type="button" className="clip-result-play" aria-label={`Play ${clip.title}`} onClick={() => playGeneratedClip(index)}><Play size={16} fill="currentColor" /></button>
            <a className="clip-result-download" href={clip.url} download={`${clip.title}.mp4`} aria-label={`Download ${clip.title}`}><Download size={17} /></a>
          </article>)}
          <div className="clip-result-selection">{selected.size} of {clips.length} selected</div>
        </div>}
        {tab === "transcription" && <div className="clip-transcript-panel">
          <div className="clip-transcript-tools"><label><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search in transcription..." aria-label="Search transcript" /></label><Button variant="outline" size="icon" aria-label="Download transcript" onClick={downloadTranscript} disabled={!transcript.length}><Download size={17} /></Button></div>
          {transcriptRows.length ? <div className="clip-transcript-list">{transcriptRows.map((row, index) => <button type="button" className="clip-transcript-row" key={`${row.start}-${index}`} onClick={() => previewTranscriptMoment(row.start)}><time>{formatTime(row.start)} – {formatTime(row.end)}</time><span>{row.text}</span></button>)}</div> : <div className="clip-results-empty"><Captions size={22} /><strong>{transcript.length ? "No matching transcript lines" : "Transcript not available"}</strong><span>{transcript.length ? "Try another search phrase." : "This project was generated before transcript saving was added."}</span></div>}
        </div>}
        {tab === "insights" && <div className="clip-insights-panel">
          <div className="clip-insights-intro"><h2>Video Insights</h2><p>AI analysis of your video content.</p></div>
          <div className="clip-insight-stats"><article><Clock3 /><strong>{sourceDuration ? formatTime(sourceDuration) : "—"}</strong><small>Total Duration</small></article><article><Scissors /><strong>{clips.length}</strong><small>Clips Created</small></article><article><Play /><strong>{coverage === null ? "—" : `${coverage}%`}</strong><small>Clip Coverage</small></article><article><Captions /><strong>{wordCount.toLocaleString()}</strong><small>Transcript Words</small></article></div>
          <div className="clip-insight-details"><section className="clip-insight-topics"><h3>Key Topics</h3>{topics.length ? <ol>{topics.map((topic, index) => <li key={topic}><span>{index + 1}</span>{topic}</li>)}</ol> : <p>Insights are not available for this project.</p>}</section><div className="clip-insight-copy"><section><h3><FileText size={16} /> Summary</h3><p>{job.insights?.summary || "A summary was not saved for this project."}</p></section><section><h3><Search size={16} /> Topics</h3><div className="clip-topic-tags">{topics.length ? topics.map((topic) => <span key={topic}>{topic}</span>) : <span>No topics yet</span>}</div></section></div></div>
        </div>}
      </Card>
    </div>
    <div className="clip-results-coming-soon"><span><Sparkles size={22} /></span><div><strong>Editing is coming soon!</strong><small>You’ll be able to fine-tune clips, adjust timing, add effects, and more in a future update.</small></div><Badge variant="outline">Coming soon</Badge></div>
  </div>;
}

function ProcessRow({ done, active, label, detail }: { done: boolean; active: boolean; label: string; detail: string }) {
  return <div className={`clip-process-row${done ? " is-done" : active ? " is-active" : ""}`}>
    <span className="clip-process-icon">{done ? <Check size={15} /> : active ? <Loader2 size={16} className="animate-spin" /> : <span />}</span>
    <span className="clip-process-copy"><strong>{label}</strong><small>{detail}</small></span>
    <span className="clip-process-status">{done ? "Completed" : active ? "In progress" : "Pending"}</span>
  </div>;
}

function JobHistory({ jobs, loading, loadError, available, onRetry, onOpen }: { jobs: Job[]; loading: boolean; loadError: string; available: boolean; onRetry: (id: string) => void; onOpen: (job: Job) => void }) {
  const visible = jobs.filter((job) => job.status !== "uploading");
  return <section className="clip-history">
    <div className="clip-history-heading"><span><h2>Your clipping projects</h2><p>Check progress and revisit finished clips.</p></span><Badge variant="outline">{visible.length} projects</Badge></div>
    {!loading && !available && !loadError && <Alert className="clip-flow-alert"><AlertDescription>Clipping is temporarily unavailable. Please check back shortly.</AlertDescription></Alert>}
    {loadError ? <Alert variant="destructive" className="clip-flow-alert"><AlertDescription className="clip-load-error">{loadError}<Button size="sm" variant="outline" onClick={() => onRetry("")}><RefreshCw size={15} /> Retry</Button></AlertDescription></Alert>
      : loading ? <div className="clip-history-skeletons"><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-24 rounded-xl" /></div>
        : visible.length === 0 ? <Card className="clip-history-empty"><CardContent><span className="clip-empty-icon"><Scissors size={24} /></span><strong>No clipping projects yet</strong><p>Add a video above and your finished clips will appear here.</p></CardContent></Card>
          : <div className="clip-job-list">{visible.map((job) => <article className="clip-job-row" key={job.id}>
            <span className="clip-job-icon">{job.status === "completed" ? <CheckCircle2 size={19} /> : job.status === "failed" ? <Info size={19} /> : <Loader2 size={18} className="animate-spin" />}</span>
            <span className="clip-job-copy"><strong title={job.source_name}>{job.source_name}</strong><small>{job.status === "failed" ? job.error || job.stage : `${job.stage} · ${job.ratio || "9:16"} · ${job.requested_clips || "—"} clips`}</small></span>
            <Badge variant={job.status === "failed" ? "destructive" : job.status === "completed" ? "secondary" : "outline"}>{job.status}</Badge>
            {job.status === "queued" && job.stage === "Queue delivery pending" ? <Button size="sm" variant="outline" onClick={() => onRetry(job.id)}>Retry</Button>
              : <Button size="sm" variant="ghost" onClick={() => onOpen(job)}>{job.status === "completed" ? "View clips" : "View progress"}<ChevronRight size={15} /></Button>}
          </article>)}</div>}
  </section>;
}

export function ClippingWorkspace() {
  const router = useRouter();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<FlowStep>("upload");
  const [ratio, setRatio] = useState<ClipRatio>("9:16");
  const [count, setCount] = useState("3");
  const [durationRange, setDurationRange] = useState<ClipDurationRange>("30-60");
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>("auto");
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState("");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const uploadRequest = useRef<XMLHttpRequest | null>(null);
  const openedDeepLink = useRef<string | null>(null);

  useEffect(() => {
    const preferences = readAIPreferences();
    if (clipRatios.includes(preferences.ratio as ClipRatio)) setRatio(preferences.ratio as ClipRatio);
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch("/api/clipping", { signal, cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Your clips could not be loaded. Please try again.");
    const nextJobs = data.jobs as Job[];
    setJobs((previous) => {
      const serverIds = new Set(nextJobs.map((job) => job.id));
      const pendingUploads = previous.filter((job) => job.status === "uploading" && !serverIds.has(job.id));
      return [...pendingUploads, ...nextJobs];
    });
    setAvailable(data.available !== false);
    setLoadError("");
    setLoading(false);
    return data.available !== false && nextJobs.some((job) => ["queued", "processing"].includes(job.status));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    async function poll() {
      try {
        if (await refresh(controller.signal) && !disposed) timer = setTimeout(poll, 4000);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setLoadError(cause instanceof Error ? cause.message : "Could not load clipping projects.");
          setLoading(false);
        }
      }
    }
    void poll();
    return () => { disposed = true; controller.abort(); if (timer) clearTimeout(timer); };
  }, [refresh, refreshKey]);

  useEffect(() => {
    const requestedJobId = new URLSearchParams(window.location.search).get("jobId");
    if (!requestedJobId || openedDeepLink.current === requestedJobId) return;
    const requestedJob = jobs.find((job) => job.id === requestedJobId);
    if (!requestedJob) return;
    openedDeepLink.current = requestedJobId;
    setActiveJobId(requestedJob.id);
    setStep("generate");
    setFile(null);
  }, [jobs]);

  useEffect(() => () => uploadRequest.current?.abort(), []);
  const activeJob = jobs.find((job) => job.id === activeJobId) || null;
  const hasActiveJob = jobs.some((job) => ["queued", "processing"].includes(job.status));

  function selectFile(next?: File | null) {
    if (next === null) { setFile(null); return; }
    if (!next || hasActiveJob) return;
    if (!next.type.startsWith("video/")) { setError("Choose a video file in MP4, MOV, or WebM format."); return; }
    if (!next.size || next.size > 524288000) { setError("Choose a video under 500 MB."); return; }
    setFile(next);
    setError("");
  }

  async function retryDelivery(id: string) {
    try {
      const response = await fetch("/api/clipping", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete", id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not queue this clipping project.");
      setError("");
      setRefreshKey((key) => key + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not queue this clipping project.");
    }
  }

  function openJob(job: Job) {
    if (job.status === "completed") {
      router.push(`/dashboard/project/clipping/${encodeURIComponent(job.id)}`);
      return;
    }
    setActiveJobId(job.id);
    setStep("generate");
    setFile(null);
  }

  async function startGeneration() {
    const uploadFile = file;
    if (!uploadFile || busy || hasActiveJob || !available) return;
    setBusy(true);
    setError("");
    setUploadProgress(0);
    let jobId: string | null = null;
    try {
      const response = await fetch("/api/clipping", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: uploadFile.name, size: uploadFile.size, content_type: uploadContentType(uploadFile), count: Number(count), ratio, duration_range: durationRange, caption_style: captionStyle, instructions }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create the clipping project.");
      jobId = data.id as string;
      setActiveJobId(jobId);
      setStep("generate");
      const localJob: Job = { id: jobId, source_name: uploadFile.name, status: "uploading", stage: "Uploading video", progress: 0, outputs: [], requested_clips: Number(count), ratio, duration_range: durationRange, caption_style: captionStyle };
      setJobs((previous) => [localJob, ...previous.filter((job) => job.id !== jobId)]);

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        uploadRequest.current = xhr;
        xhr.open("PUT", data.url);
        xhr.setRequestHeader("Content-Type", data.content_type || uploadContentType(uploadFile));
        xhr.timeout = 900000;
        xhr.upload.onprogress = (event) => { if (event.lengthComputable) setUploadProgress(Math.round((event.loaded / event.total) * 100)); };
        xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Upload failed. Please try again."));
        xhr.onerror = () => reject(new Error("Upload interrupted. Please try again."));
        xhr.ontimeout = () => reject(new Error("Upload timed out. Please try again."));
        xhr.onabort = () => reject(new Error("Upload canceled."));
        xhr.send(uploadFile);
      });

      const complete = await fetch("/api/clipping", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete", id: jobId }) });
      const completeData = await complete.json();
      if (!complete.ok) {
        setJobs((previous) => previous.map((job) => job.id === jobId ? { ...job, status: "queued", stage: complete.status >= 500 ? "Queue delivery pending" : "Could not queue" } : job));
        throw new Error(completeData.error || "Your upload finished, but the job could not be queued.");
      }
      setJobs((previous) => previous.map((job) => job.id === jobId ? { ...job, status: "queued", stage: "Queued", progress: 0 } : job));
      setFile(null);
      if (input.current) input.current.value = "";
      setRefreshKey((key) => key + 1);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Upload failed. Please try again.";
      setError(message);
      if (jobId && uploadRequest.current?.status === 0) {
        setJobs((previous) => previous.filter((job) => job.id !== jobId));
        setActiveJobId(null);
        setStep("configure");
      }
    } finally {
      setBusy(false);
      uploadRequest.current = null;
    }
  }

  const showResults = step === "generate" && activeJob?.status === "completed";
  const pageTitle = step === "upload" ? "Create a New Clipping Project" : step === "configure" ? "Configure Your Clips" : activeJob?.status === "completed" ? "Clips are Ready!" : "Generating Your Clips";
  const pageDescription = step === "upload" ? "Turn your long video into short, engaging clips." : step === "configure" ? "Set how you want AI to create your short clips." : activeJob?.status === "completed" ? `We generated ${activeJob.outputs.length} clips from your video using AI.` : "AI is analyzing your video and creating the best clips.";

  return <main className="dash-main clip-flow">
    <div className="clip-breadcrumb"><Link href="/dashboard"><ArrowLeft size={18} /><span>AI Clipping</span></Link><ChevronRight size={16} />{showResults ? <><span className="clip-breadcrumb-project">{activeJob.source_name}</span><ChevronRight size={16} /></> : null}<span>{step === "upload" ? "New Project" : step === "configure" ? "Configure" : showResults ? "Results" : "Generate"}</span></div>
    <header className={`clip-flow-heading${showResults ? " clip-results-page-heading" : ""}`}><span><h1>{pageTitle}</h1><p>{pageDescription}</p></span>{!showResults && <Stepper step={step} />}</header>

    {step === "upload" && <UploadStep file={file} setFile={selectFile} dragging={dragging} setDragging={setDragging} onContinue={() => { setError(""); setStep("configure"); }} active={hasActiveJob} disabled={hasActiveJob || !available} available={available} inputRef={input} />}
    {step === "configure" && file && <ConfigureStep file={file} ratio={ratio} setRatio={setRatio} count={count} setCount={setCount} durationRange={durationRange} setDurationRange={setDurationRange} captionStyle={captionStyle} setCaptionStyle={setCaptionStyle} instructions={instructions} setInstructions={setInstructions} onBack={() => { setError(""); setStep("upload"); }} onGenerate={() => void startGeneration()} busy={busy} error={error} />}
    {step === "configure" && !file && <Card className="clip-missing-file"><CardContent><Info size={20} /><span><strong>Select a video to continue</strong><small>Your settings are saved. Return to upload your video.</small></span><Button onClick={() => setStep("upload")}>Back to upload <ArrowRight size={16} /></Button></CardContent></Card>}
    {step === "generate" && activeJob?.status === "completed" && <ResultsStep job={activeJob} />}
    {step === "generate" && activeJob?.status !== "completed" && <GenerationStep job={activeJob} file={file} uploadProgress={uploadProgress} onBack={() => { setStep("configure"); setError(""); }} onRetryDelivery={(id) => void retryDelivery(id)} />}

    {step === "upload" && <JobHistory jobs={jobs} loading={loading} loadError={loadError} available={available} onRetry={(id) => id ? void retryDelivery(id) : setRefreshKey((key) => key + 1)} onOpen={openJob} />}
    {error && step !== "configure" && <Alert variant="destructive" className="clip-flow-alert"><AlertDescription>{error}</AlertDescription></Alert>}
  </main>;
}
