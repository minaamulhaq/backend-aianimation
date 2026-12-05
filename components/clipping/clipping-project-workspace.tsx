"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useUser } from "@clerk/nextjs";
import { ArrowDownToLine, ChevronRight, Cloud, Download, FileText, Image as ImageIcon, LoaderCircle, Scissors, Share2, Sparkles, Subtitles } from "lucide-react";

type ClipOutput = { title: string; duration: number; start?: number | null; end?: number | null; url: string; download_url?: string };
type ClipJob = { id: string; source_name: string; status: string; stage: string; progress: number; error?: string | null; outputs: ClipOutput[]; source_preview_url?: string; source_duration?: number | null; transcript?: { start: number; end: number; text: string }[]; insights?: { summary: string; key_topics: string[] } | null; ratio?: string; created_at?: string };
type DetailResponse = { jobs?: ClipJob[]; error?: string };
type Tab = "clips" | "insights" | "transcript";

function time(value: number) { if (!Number.isFinite(value) || value < 0) return "0:00"; return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`; }

export function ClippingProjectWorkspace() {
  const params = useParams<{ id: string }>();
  const { user } = useUser();
  const id = params.id;
  const [job, setJob] = useState<ClipJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("clips");
  const [selected, setSelected] = useState<number[]>([]);
  const [preview, setPreview] = useState<string>("");
  const [frameRatio, setFrameRatio] = useState<number | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/clipping?jobId=${encodeURIComponent(id)}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => { const data = await response.json() as DetailResponse; if (!response.ok) throw new Error(data.error || "This project could not be loaded."); const found = data.jobs?.[0]; if (!found) throw new Error("This clipping project was not found."); setJob(found); setSelected(found.outputs.map((_, index) => index)); setPreview(found.source_preview_url || found.outputs[0]?.url || ""); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "This project could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id]);
  useEffect(() => { setFrameRatio(null); }, [preview]);

  const title = useMemo(() => job?.source_name.replace(/\.[^.]+$/, "") || "Clipping project", [job?.source_name]);
  const selectedCount = selected.length;
  function toggle(index: number) { setSelected(current => current.includes(index) ? current.filter(value => value !== index) : [...current, index].sort((a, b) => a - b)); }
  function download(indices: number[]) { indices.forEach(index => { const clip = job?.outputs[index]; if (!clip) return; const anchor = document.createElement("a"); anchor.href = clip.download_url || clip.url; anchor.download = `${clip.title || `clip-${index + 1}`}.mp4`; anchor.rel = "noreferrer"; anchor.click(); }); }
  async function share() { try { await navigator.clipboard.writeText(window.location.href); setNotice("Project link copied"); window.setTimeout(() => setNotice(""), 2200); } catch { setNotice("Copy the project URL from your browser"); } }

  if (loading) return <main className="dash-main clip-project-loading"><LoaderCircle className="spin" size={23} /> Loading project…</main>;
  if (error || !job) return <main className="dash-main clip-project-loading"><strong>{error || "Project unavailable"}</strong><Link href="/dashboard/projects">Back to My Projects</Link></main>;
  return <main className="dash-main clip-project-page">
    <header className="clip-project-topbar">
      <div className="clip-project-crumbs"><Link href="/dashboard/projects" aria-label="Back to My Projects">←</Link><Link href="/dashboard/projects">My Projects</Link><ChevronRight size={15}/><span>{title} (Clipping)</span></div>
      <div className="clip-project-actions"><span className="clip-project-saved"><Cloud size={16}/> Saved {job.created_at ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-Math.max(0, Math.floor((Date.now() - new Date(job.created_at).getTime()) / 60000)), "minute") : ""}</span><button type="button" className="clip-project-share" onClick={() => void share()}><Share2 size={16}/>{notice || "Share"}</button><button type="button" className="clip-project-export" onClick={() => download(selected)} disabled={!selectedCount}><ArrowDownToLine size={16}/> Export{selectedCount ? ` (${selectedCount})` : ""}</button><span className="clip-project-avatar">{user?.imageUrl ? <img src={user.imageUrl} alt=""/> : (user?.firstName?.[0] || "M") + (user?.lastName?.[0] || "I")}</span></div>
    </header>
    {job.status !== "completed" && <div className="clip-project-status" role="status">{job.status === "failed" ? job.error || "Clip generation failed" : `${job.stage || "Processing"}${job.progress ? ` · ${job.progress}%` : ""}`}</div>}
    <section className="clip-project-source-card">
      <div className="clip-project-main-preview" style={frameRatio ? { aspectRatio: String(frameRatio) } : undefined}><video key={preview} src={preview || job.source_preview_url} controls playsInline preload="metadata" onLoadedMetadata={event => { const video = event.currentTarget; if (video.videoWidth && video.videoHeight) setFrameRatio(video.videoWidth / video.videoHeight); }} /><span className="clip-project-ratio">{job.ratio || "9:16"}</span></div>
      <div className="clip-project-source-info"><div><h1>{title}</h1><span className="clip-project-kind"><Scissors size={14}/> Clipping</span></div><p className="clip-project-facts"><span>◷ {time(job.source_duration || 0)}</span><span>•</span><span>{job.ratio || "9:16"}</span><span>•</span><span>1080p</span></p><p className="clip-project-description">Automatically generated clips from your video.</p><p className="clip-project-filename"><ImageIcon size={17}/>{job.source_name}</p></div>
      <button className="clip-project-more" type="button" aria-label="More project actions">•••</button>
    </section>
    <nav className="clip-project-tabs" role="tablist" aria-label="Project content">{([ ["clips", `Generated Clips (${job.outputs.length})`, Scissors], ["insights", "Insights", Sparkles], ["transcript", "Transcript", Subtitles] ] as const).map(([value, label, Icon]) => <button type="button" role="tab" aria-selected={tab === value} className={tab === value ? "is-active" : ""} key={value} onClick={() => setTab(value)}><Icon size={16}/>{label}</button>)}</nav>
    {tab === "clips" && <section className="clip-project-library" aria-label="Generated clips"><div className="clip-project-select-row"><label><input type="checkbox" checked={selected.length === job.outputs.length && job.outputs.length > 0} onChange={() => setSelected(selected.length === job.outputs.length ? [] : job.outputs.map((_, index) => index))}/> Select All</label><div><span>{selectedCount} selected</span><button type="button" className="clip-project-secondary" disabled={!selectedCount} onClick={() => download(selected)}><Download size={16}/> Download Selected</button><button type="button" className="clip-project-export" onClick={() => download(job.outputs.map((_, index) => index))}><Download size={16}/> Download All</button></div></div>
      {job.outputs.length ? <div className="clip-project-grid">{job.outputs.map((clip, index) => <article className={`clip-project-clip${preview === clip.url ? " is-playing" : ""}`} key={clip.url}><button type="button" className="clip-project-thumb" onClick={() => setPreview(clip.url)} aria-label={`Preview ${clip.title || `clip ${index + 1}`}`}><video src={clip.url} muted playsInline preload="metadata" onLoadedMetadata={event => { const video = event.currentTarget; if (video.duration > 0) video.currentTime = Math.min(.15, video.duration / 2); }}/><span>{time(clip.duration)}</span></button><label className="clip-project-clip-title"><input type="checkbox" checked={selected.includes(index)} onChange={() => toggle(index)}/><span>{clip.title || `Clip ${index + 1}`}</span><button type="button" aria-label={`Download ${clip.title}`} onClick={() => download([index])}><Download size={16}/></button></label></article>)}</div> : <div className="clip-project-empty"><Scissors size={23}/><strong>Clips are still processing</strong><span>{job.stage || "Your clips will appear here when they are ready."}</span></div>}
    </section>}
    {tab === "insights" && <section className="clip-project-content-panel"><h2>Video Insights</h2><p>AI analysis of your video content.</p><div className="clip-project-insights-stats"><article><strong>{time(job.source_duration || 0)}</strong><span>Total Duration</span></article><article><strong>{job.outputs.length}</strong><span>Clips Created</span></article><article><strong>{job.outputs.length ? "AI" : "—"}</strong><span>Highlight Score</span></article><article><strong>{job.insights?.key_topics.length || 0}</strong><span>Key Topics</span></article></div><div className="clip-project-insights-columns"><article><h3>Key Topics</h3>{job.insights?.key_topics.length ? job.insights.key_topics.map((topic, index) => <p key={topic}><b>{index + 1}</b>{topic}</p>) : <span>Insights are not available for this project.</span>}</article><article><h3><FileText size={16}/> Summary</h3><p>{job.insights?.summary || "A summary was not saved for this project."}</p></article></div></section>}
    {tab === "transcript" && <section className="clip-project-content-panel"><h2>Transcript</h2><div className="clip-project-transcript">{job.transcript?.length ? job.transcript.map((line, index) => <button key={`${line.start}-${index}`} type="button" onClick={() => { const video = document.querySelector<HTMLVideoElement>(".clip-project-main-preview video"); if (video) { video.currentTime = line.start; void video.play(); } }}><time>{time(line.start)} – {time(line.end)}</time><span>{line.text}</span></button>) : <p>No transcript was saved for this project.</p>}</div></section>}
  </main>;
}
