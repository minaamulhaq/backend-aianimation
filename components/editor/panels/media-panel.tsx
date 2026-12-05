"use client";

import { useRef, type ChangeEvent, type RefObject } from "react";
import { AudioLines, Film, Image as ImageIcon, MoreHorizontal, Plus, Trash2, Upload, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { type EditorAsset, type EditorClip, editorAssetKind } from "@/lib/editor/document";
import { MOTION_MEDIA_MIME, type MotionMediaPayload } from "@/lib/editor/media-drop";

type PreviewAsset = EditorAsset & { previewUrl: string; transcriptStatus?: "not_requested" | "queued" | "processing" | "ready" | "failed" };

export function MediaPanel({ assets, clips, selectedClipId, fps, uploading, uploadError, mediaDeleteError, pendingDeleteMediaName, deletingMediaId, requestingTranscriptId, fileInput, onUpload, onAddClip, onSelectClip, onRemoveClip, onDeleteMedia, onRetryDelete, onRequestTranscript, onImportTranscript, transcriptImportError }: {
  assets: PreviewAsset[];
  clips: EditorClip[];
  selectedClipId: string;
  fps: number;
  uploading: boolean;
  uploadError: string;
  mediaDeleteError: string;
  pendingDeleteMediaName: string;
  deletingMediaId: string;
  requestingTranscriptId: string;
  fileInput: RefObject<HTMLInputElement | null>;
  onUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onAddClip: (assetId: string) => void;
  onSelectClip: (clipId: string) => void;
  onRemoveClip: (clipId: string) => void;
  onDeleteMedia: (mediaId: string) => void;
  onRetryDelete: (mediaId: string) => void;
  onRequestTranscript: (mediaId: string) => void;
  onImportTranscript: (mediaId: string, file: File) => void;
  transcriptImportError: string;
}) {
  const transcriptInput = useRef<HTMLInputElement>(null);
  const transcriptTarget = useRef("");
  const chooseTranscript = (mediaId: string) => {
    transcriptTarget.current = mediaId;
    transcriptInput.current?.click();
  };
  const handleTranscriptFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file && transcriptTarget.current) onImportTranscript(transcriptTarget.current, file);
  };
  return <>
    <input ref={fileInput} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-m4v,audio/mpeg,audio/mp3,audio/mp4,audio/aac,audio/wav,audio/x-wav,audio/ogg,audio/webm,image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={onUpload} />
    <input ref={transcriptInput} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden onChange={handleTranscriptFile} />
    <div className="editor-panel-content">
      <div className="editor-panel-heading"><div><h2>Media</h2><p>{assets.length} files in this project</p></div><button type="button" onClick={() => fileInput.current?.click()} disabled={uploading} aria-label="Import media"><Plus size={17} /></button></div>
      <button className="editor-import-button" type="button" onClick={() => fileInput.current?.click()} disabled={uploading}><Upload size={16} />{uploading ? "Uploading..." : "Import media"}</button>
      {uploadError && <div role="alert" className="editor-inline-error">{uploadError}</div>}
      {mediaDeleteError && <div role="alert" className="editor-inline-error">{mediaDeleteError}{pendingDeleteMediaName && <Button type="button" variant="outline" size="sm" onClick={() => onRetryDelete(pendingDeleteMediaName)} disabled={Boolean(deletingMediaId)}>Retry storage cleanup</Button>}</div>}
      {transcriptImportError && <div role="alert" className="editor-inline-error">{transcriptImportError}</div>}
      <div className="editor-media-list">
        {assets.map((asset) => {
          const clip = clips.find((item) => item.assetId === asset.id);
          const kind = editorAssetKind(asset);
          const addLabel = selectedClipId ? "Insert after selected clip" : "Add to timeline";
          return <div className={`editor-media-item ${clip?.id === selectedClipId ? "is-selected" : ""}`} key={asset.id}>
            <button type="button" draggable className="editor-media-select" onClick={() => clip ? onSelectClip(clip.id) : onAddClip(asset.id)} onDragStart={(event) => {
              const payload: MotionMediaPayload = { id: asset.id, kind, name: asset.name, url: asset.previewUrl, thumbnailUrl: asset.thumbnailDataUrl ?? null, width: asset.width ?? null, height: asset.height ?? null, durationSec: asset.durationInFrames / fps };
              event.dataTransfer.setData(MOTION_MEDIA_MIME, JSON.stringify(payload));
              event.dataTransfer.effectAllowed = "copy";
            }}>
              <span className={`editor-media-thumb ${kind}`}>
                {kind === "image" ? <img src={asset.previewUrl} alt="" loading="lazy" /> : kind === "video" && asset.thumbnailDataUrl ? <img src={asset.thumbnailDataUrl} alt="" loading="lazy" /> : kind === "video" ? <video src={asset.previewUrl} muted preload="none" /> : null}
                {kind === "audio" ? <AudioLines size={18} /> : kind === "image" ? <ImageIcon size={16} /> : <Video size={15} />}
              </span>
              <span className="editor-media-details"><strong>{asset.name}</strong><small>{formatTime(asset.durationInFrames / fps)} - {formatSize(asset.size)}</small>{kind !== "image" && asset.transcriptStatus && <small className="editor-media-transcript-status">Transcript: {asset.transcriptStatus.replaceAll("_", " ")}</small>}</span>
            </button>
            <Button variant="ghost" size="icon" type="button" className="editor-media-add-trigger" title={addLabel} aria-label={`${addLabel}: ${asset.name}`} onClick={() => onAddClip(asset.id)}><Plus size={15} /></Button>
            <DropdownMenu>
              <DropdownMenuTrigger type="button" className="editor-media-menu-trigger" aria-label={`Actions for ${asset.name}`}><MoreHorizontal size={17} /></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onAddClip(asset.id)}><Plus size={14} />{addLabel}</DropdownMenuItem>
                {kind !== "image" && <DropdownMenuItem onSelect={() => chooseTranscript(asset.id)}>Import transcript (.srt/.vtt)</DropdownMenuItem>}
                {kind === "video" && <DropdownMenuItem disabled={uploading || requestingTranscriptId === asset.id || deletingMediaId === asset.id || asset.transcriptStatus === "ready" || asset.transcriptStatus === "queued" || asset.transcriptStatus === "processing"} onSelect={() => onRequestTranscript(asset.id)}>{asset.transcriptStatus === "ready" ? "Transcript saved" : asset.transcriptStatus === "queued" || asset.transcriptStatus === "processing" ? "Transcription in progress" : asset.transcriptStatus === "failed" ? "Retry transcription" : "Request transcription"}</DropdownMenuItem>}
                <DropdownMenuItem disabled={!clip || deletingMediaId === asset.id} variant="destructive" onSelect={() => clip && onRemoveClip(clip.id)}><Trash2 size={14} />Delete clip from timeline</DropdownMenuItem>
                <DropdownMenuItem disabled={uploading || deletingMediaId === asset.id || requestingTranscriptId === asset.id} variant="destructive" onSelect={() => onDeleteMedia(asset.id)}><Trash2 size={14} />Delete media and stored file</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>;
        })}
      </div>
      {assets.length === 0 && <div className="editor-empty-panel"><Film size={23} /><strong>Your media will appear here</strong><span>Upload a video to start editing.</span></div>}
    </div>
  </>;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function formatSize(size: number) {
  return size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(size / 1024 ** 2))} MB`;
}
