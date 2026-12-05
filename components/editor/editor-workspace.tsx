"use client";

import { ChangeEvent, Dispatch, MouseEvent, SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bot, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, CircleStop, Copy, Crop, Film, Layers, LoaderCircle, Moon, MousePointer2, Music2, Pause, Play, Plus, Redo2, Scissors, Shapes, Sun, Trash2, Type, Undo2, Upload, Video, ZoomIn, ZoomOut } from "lucide-react";
import { editorAssetKind, editorFrameToSeconds, editorSecondsToFrame, getEditorAnimationRenderGroups, getEditorDurationInFrames, getEditorOverlayLanes, moveEditorOverlayLayer, normalizeEditorDocument, removeMediaFromEditorDocument, type EditorAsset, type EditorClip, type EditorDocument, type EditorOverlay, type EditorOverlayPosition } from "@/lib/editor/document";
import { editorContentType, inspectEditorFile } from "@/lib/editor/media-metadata";
import { createEditorContactSheet } from "@/lib/editor/contact-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EditorTimeline } from "@/components/editor/editor-timeline";
import { LeftPanel } from "@/components/editor/left-panel";
import type { PanelTab } from "@/components/editor/panel-tabs";
import { MediaPanel } from "@/components/editor/panels/media-panel";
import { TextPanel } from "@/components/editor/panels/text-panel";
import { ElementsPanel } from "@/components/editor/panels/elements-panel";
import { ClaudePanel } from "@/components/editor/panels/claude-panel";
import { EditorHyperframesPlayer, type EditorHyperframesController } from "@/components/editor/editor-hyperframes-player";
import { EditorRemotionLanePreview } from "@/components/editor/editor-remotion-lane-preview";
import { useEditorLocalMedia } from "@/components/editor/use-editor-local-media";
import { EditorOverlayPreview } from "@/components/editor/editor-overlay-preview";
import { EditorClipTransform } from "@/components/editor/editor-clip-transform";
import { captionCues, createOverlay, ELEMENT_PRESETS, type ElementPreset, type TextPreset } from "@/lib/editor/presets";
import { parseTimedCaptions } from "@/lib/editor/captions";

type PreviewAsset = EditorAsset & { previewUrl: string; transcriptStatus?: "not_requested" | "queued" | "processing" | "ready" | "failed" };
type Props = { userId: string; projectId: string; title: string; initialUpdatedAt: string; initialDocument: EditorDocument; assets: PreviewAsset[] };
type SaveState = "saved" | "saving" | "error" | "conflict";
type EditorPanel = "media" | "text" | "elements" | "claude";
type EditorExportJob = { id: string; status: "queued" | "rendering" | "completed" | "failed" | "cancelled"; progress: number; error: string | null; source_updated_at: string; credit_cost: number; credit_status: "legacy" | "reserved" | "charged" | "refunded" };

const formatTime = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
};

export default function EditorWorkspace({ userId, projectId, title: initialTitle, initialUpdatedAt, initialDocument, assets: initialAssets }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle);
  const [document, setDocumentState] = useState(initialDocument);
  const documentRef = useRef(initialDocument);
  const historyRef = useRef<{ past: EditorDocument[]; future: EditorDocument[] }>({ past: [], future: [] });
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const [assets, setAssets] = useState(initialAssets);
  const [selectedClipId, setSelectedClipId] = useState(initialDocument.clips[0]?.id || "");
  const [selectedOverlayId, setSelectedOverlayId] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState("");
  const [saveCycle, setSaveCycle] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [mediaDeleteError, setMediaDeleteError] = useState("");
  const [pendingMediaCleanup, setPendingMediaCleanup] = useState<PreviewAsset | null>(null);
  const [deletingMediaId, setDeletingMediaId] = useState("");
  const [requestingTranscriptId, setRequestingTranscriptId] = useState("");
  const [editorExport, setEditorExport] = useState<(EditorExportJob & { downloadUrl: string | null }) | null>(null);
  const [exportStarting, setExportStarting] = useState(false);
  const [cancellingExportId, setCancellingExportId] = useState("");
  const [editorExportError, setEditorExportError] = useState("");
  const exportStatusRevision = useRef(0);
  const cancellingExportIdRef = useRef("");
  const [captionImportError, setCaptionImportError] = useState("");
  const [mediaTranscriptImportError, setMediaTranscriptImportError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [playheadFrame, setPlayheadFrame] = useState(initialDocument.clips[0]?.startFrame ?? 0);
  const [allowNetworkCaching, setAllowNetworkCaching] = useState(false);
  const [zoom, setZoom] = useState(0.36);
  const [timelineZoom, setTimelineZoom] = useState(52);
  const [activePanel, setActivePanel] = useState<EditorPanel>("media");
  const [inspectorTab, setInspectorTab] = useState<"style" | "motion">("style");
  const [hasActiveClaudeKey, setHasActiveClaudeKey] = useState(false);
  const [pendingDraftDocument, setPendingDraftDocument] = useState<EditorDocument | null>(null);
  const pendingDraftMediaRefresh = useRef("");
  const [darkCanvas, setDarkCanvas] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const captionInput = useRef<HTMLInputElement>(null);
  const playerRef = useRef<EditorHyperframesController>(null);
  const lastPlayheadUiUpdate = useRef(0);
  const pendingUploadIds = useRef(new Set<string>());
  const deletedPendingClipIds = useRef(new Set<string>());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expectedUpdatedAt = useRef(initialUpdatedAt);
  const lastSavedDraft = useRef({ title: initialTitle, document: initialDocument });
  const latestDraft = useRef({ title, document });
  const saveConflict = useRef(false);
  const saveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const setDocument = useCallback<Dispatch<SetStateAction<EditorDocument>>>((action) => {
    const previous = documentRef.current;
    const next = typeof action === "function" ? action(previous) : action;
    if (next === previous || JSON.stringify(next) === JSON.stringify(previous)) return;
    const past = [...historyRef.current.past, previous].slice(-50);
    historyRef.current = { past, future: [] };
    documentRef.current = next;
    setDocumentState(next);
    setHistoryState({ canUndo: true, canRedo: false });
  }, []);
  const undo = useCallback(() => {
    const { past, future } = historyRef.current;
    const previous = past.at(-1);
    if (!previous) return;
    historyRef.current = { past: past.slice(0, -1), future: [documentRef.current, ...future].slice(0, 50) };
    documentRef.current = previous;
    setDocumentState(previous);
    setHistoryState({ canUndo: past.length > 1, canRedo: true });
  }, []);
  const redo = useCallback(() => {
    const { past, future } = historyRef.current;
    const next = future[0];
    if (!next) return;
    const nextPast = [...past, documentRef.current].slice(-50);
    const nextFuture = future.slice(1);
    historyRef.current = { past: nextPast, future: nextFuture };
    documentRef.current = next;
    setDocumentState(next);
    setHistoryState({ canUndo: nextPast.length > 0, canRedo: nextFuture.length > 0 });
  }, []);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === "Escape") {
        setSelectedOverlayId("");
        setSelectedClipId("");
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo(); else undo();
      } else if (event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [redo, undo]);
  const currentSelectedClipId = selectedClipId && document.clips.some((clip) => clip.id === selectedClipId) ? selectedClipId : selectedClipId ? document.clips[0]?.id ?? "" : "";
  const currentSelectedOverlayId = document.overlays.some((overlay) => overlay.id === selectedOverlayId) ? selectedOverlayId : "";
  const selectedClip = document.clips.find((clip) => clip.id === currentSelectedClipId);
  const selectedAsset = assets.find((asset) => asset.id === selectedClip?.assetId);
  const activeClipId = selectedClip?.id ?? "";
  const selectedOverlay = document.overlays.find((overlay) => overlay.id === currentSelectedOverlayId);
  const { localSources, addLocalMedia, removeLocalMedia } = useEditorLocalMedia(userId, projectId, assets, selectedAsset?.id ?? "", allowNetworkCaching);
  useEffect(() => {
    let active = true;
    void fetch(`/api/editor/projects/${projectId}/export`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return null;
      return response.json() as Promise<{ export?: EditorExportJob | null; downloadUrl?: string | null }>;
    }).then((result) => {
      if (active && result?.export) setEditorExport({ ...result.export, downloadUrl: result.downloadUrl ?? null });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [projectId]);
  useEffect(() => {
    if (!editorExport || (editorExport.status !== "queued" && editorExport.status !== "rendering")) return;
    let active = true;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      const revision = exportStatusRevision.current;
      try {
        const response = await fetch(`/api/editor/projects/${projectId}/export?exportId=${encodeURIComponent(editorExport.id)}`, { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json() as { export?: EditorExportJob | null; downloadUrl?: string | null };
        if (active && revision === exportStatusRevision.current && cancellingExportIdRef.current !== editorExport.id && result.export) {
          setEditorExport({ ...result.export, downloadUrl: result.downloadUrl ?? null });
        }
      } catch { /* The next poll can recover from a temporary status request failure. */ }
      finally { polling = false; }
    };
    const timer = window.setInterval(() => void poll(), 2000);
    void poll();
    return () => { active = false; window.clearInterval(timer); };
  }, [editorExport?.id, editorExport?.status, projectId]);
  useEffect(() => {
    const pendingIds = assets.filter((asset) => asset.transcriptStatus === "queued" || asset.transcriptStatus === "processing").map((asset) => asset.id);
    if (!pendingIds.length) return;
    let cancelled = false;
    let polling = false;
    const pollStatuses = async () => {
      if (polling) return;
      polling = true;
      try {
        const statuses = await Promise.all(pendingIds.map(async (mediaId) => {
          const response = await fetch(`/api/editor/projects/${projectId}/media?mediaId=${encodeURIComponent(mediaId)}`, { cache: "no-store" });
          if (!response.ok) return null;
          const result = await response.json() as { status?: PreviewAsset["transcriptStatus"] };
          return result.status ? { mediaId, status: result.status } : null;
        }));
        if (cancelled) return;
        setAssets((current) => {
          let changed = false;
          const next = current.map((asset) => {
            const update = statuses.find((entry) => entry?.mediaId === asset.id);
            if (!update || update.status === asset.transcriptStatus) return asset;
            changed = true;
            return { ...asset, transcriptStatus: update.status };
          });
          return changed ? next : current;
        });
      } catch { /* Transcript polling is best-effort; the saved media status remains available on reload. */ }
      finally { polling = false; }
    };
    void pollStatuses();
    const timer = window.setInterval(() => void pollStatuses(), 4000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [assets, projectId]);
  const fps = document.frame.fps || 30;
  const previewDocument = pendingDraftDocument ?? document;
  const previewOverlays = previewDocument.overlays;
  const hyperframesDocument = previewDocument;
  const mediaOnlyOverlayIds = useMemo<string[]>(() => [], []);
  const animationLanes = useMemo(() => getEditorOverlayLanes(previewOverlays).map((lane) => ({ ...lane, overlayIds: lane.items.map((overlay) => overlay.id) })), [previewOverlays]);
  const animationRenderGroups = useMemo(() => getEditorAnimationRenderGroups(previewOverlays).map((group) => ({ ...group, overlayIds: group.items.map((overlay) => overlay.id) })), [previewOverlays]);
  const needsSeparateLanes = animationRenderGroups.some((group) => group.engine === "remotion");
  const overlayLayerOrder = useMemo(() => new Map(animationLanes.flatMap((lane, layerIndex) => lane.items.map((overlay) => [overlay.id, layerIndex] as const))), [animationLanes]);
  const hasPreviewContent = previewDocument.clips.length > 0 || previewOverlays.length > 0;
  const totalFrames = getEditorDurationInFrames(previewDocument);
  const totalDuration = editorFrameToSeconds(totalFrames, fps);
  const currentTime = selectedClip ? editorFrameToSeconds(Math.max(0, Math.min(selectedClip.durationInFrames, playheadFrame - selectedClip.startFrame)), fps) : 0;
  const handleClaudeKeyAvailabilityChange = useCallback((available: boolean) => {
    setHasActiveClaudeKey((current) => current === available ? current : available);
  }, []);
  const handlePendingDraftDocumentChange = useCallback((nextDocument: EditorDocument | null) => {
    setPendingDraftDocument((current) => JSON.stringify(current) === JSON.stringify(nextDocument) ? current : nextDocument);
  }, []);
  useEffect(() => { setPendingDraftDocument(null); }, [projectId]);
  const onPlayerFrame = useCallback((frame: number) => {
    const safeFrame = Math.max(0, Math.min(totalFrames - 1, frame));
    const now = performance.now();
    if (now - lastPlayheadUiUpdate.current < 33) return;
    lastPlayheadUiUpdate.current = now;
    setPlayheadFrame((current) => current === safeFrame ? current : safeFrame);
  }, [totalFrames]);

  useEffect(() => {
    let active = true;
    void fetch("/api/editor/projects?resource=mcp-keys", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return null;
      return response.json() as Promise<{ keys?: Array<{ revoked_at: string | null; expires_at: string | null }> }>;
    }).then((result) => {
      if (!active || !result) return;
      const hasActiveKey = (result.keys ?? []).some((key) => !key.revoked_at && (!key.expires_at || Date.parse(key.expires_at) > Date.now()));
      setHasActiveClaudeKey(hasActiveKey);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    latestDraft.current = { title, document };
  }, [title, document]);

  const save = useCallback((nextTitle: string, nextDocument: EditorDocument) => {
    const nextSave = saveQueue.current.catch(() => false).then(async () => {
      if (saveConflict.current) return false;
      setSaveState("saving");
      setSaveError("");
      try {
        const response = await fetch(`/api/editor/projects/${projectId}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: nextTitle, document: nextDocument, expectedUpdatedAt: expectedUpdatedAt.current }),
        });
        const result = await response.json().catch(() => ({})) as { error?: string; updatedAt?: string };
        if (response.status === 409) {
          saveConflict.current = true;
          setSaveError(result.error || "This project changed in another session. Your local edits are still open.");
          setSaveState("conflict");
          return false;
        }
        if (!response.ok || typeof result.updatedAt !== "string") throw new Error(result.error || "Project changes could not be saved.");
        expectedUpdatedAt.current = result.updatedAt;
        lastSavedDraft.current = { title: nextTitle, document: nextDocument };
        setSaveState("saved");
        setSaveCycle((cycle) => cycle + 1);
        return true;
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "Project changes could not be saved.");
        setSaveState("error");
        return false;
      }
    });
    saveQueue.current = nextSave;
    return nextSave;
  }, [projectId]);

  const persistedDocumentFor = useCallback((source: EditorDocument) => {
    const pendingIds = pendingUploadIds.current;
    return {
      ...source,
      assets: source.assets.filter((asset) => !pendingIds.has(asset.id)),
      clips: source.clips.filter((clip) => !pendingIds.has(clip.assetId)),
      tracks: source.clips.some((clip) => !pendingIds.has(clip.assetId)) || initialDocument.tracks.length
        ? source.tracks
        : [],
    } satisfies EditorDocument;
  }, [initialDocument.tracks.length]);

  const flushPendingSave = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (saveConflict.current) return false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const draft = latestDraft.current;
      const persistedDocument = persistedDocumentFor(draft.document);
      if (draft.title === lastSavedDraft.current.title && JSON.stringify(persistedDocument) === JSON.stringify(lastSavedDraft.current.document)) {
        return saveQueue.current;
      }
      const saved = await save(draft.title, persistedDocument);
      if (!saved) return false;
    }
    return false;
  }, [persistedDocumentFor, save]);

  const handleDeleteMedia = async (mediaId: string, retry = false) => {
    const isRetry = retry && pendingMediaCleanup?.id === mediaId;
    const asset = assets.find((item) => item.id === mediaId) ?? (isRetry ? pendingMediaCleanup : null);
    if (!asset || deletingMediaId) return;
    if (!isRetry && !window.confirm(`Permanently delete "${asset.name}" and its transcript from this project and S3?`)) return;
    setMediaDeleteError("");
    setDeletingMediaId(mediaId);
    let previousDocument: EditorDocument | null = null;
    let nextDocument: EditorDocument | null = null;
    let projectDocumentSaved = isRetry;
    let deletionConflict = false;
    try {
      if (!isRetry) {
        previousDocument = documentRef.current;
        nextDocument = removeMediaFromEditorDocument(previousDocument, mediaId);
        if (saveTimer.current) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }
        setAssets((current) => current.filter((item) => item.id !== mediaId));
        removeLocalMedia(mediaId);
        documentRef.current = nextDocument;
        setDocumentState(nextDocument);
        historyRef.current = { past: [], future: [] };
        setHistoryState({ canUndo: false, canRedo: false });
        latestDraft.current = { title, document: nextDocument };
        if (!nextDocument.clips.some((clip) => clip.id === selectedClipId)) setSelectedClipId("");
        if (!nextDocument.overlays.some((overlay) => overlay.id === selectedOverlayId)) setSelectedOverlayId("");
        const saved = await save(title, persistedDocumentFor(nextDocument));
        if (!saved) {
          documentRef.current = previousDocument;
          setDocumentState(previousDocument);
          latestDraft.current = { title, document: previousDocument };
          setAssets((current) => current.some((item) => item.id === mediaId) ? current : [...current, asset]);
          throw new Error("The project could not be saved, so media storage was left untouched. Restore from the media list or reload the project.");
        }
        projectDocumentSaved = true;
      }
      const response = await fetch(`/api/editor/projects/${projectId}/media`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId, expectedUpdatedAt: expectedUpdatedAt.current }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; deleted?: boolean; projectUpdated?: boolean; updatedAt?: string };
      if (result.projectUpdated && typeof result.updatedAt === "string") {
        expectedUpdatedAt.current = result.updatedAt;
        const serverDocument = removeMediaFromEditorDocument(documentRef.current, mediaId);
        documentRef.current = serverDocument;
        setDocumentState(serverDocument);
        latestDraft.current = { title, document: serverDocument };
        lastSavedDraft.current = { title, document: serverDocument };
      }
      if (!response.ok || result.deleted !== true) {
        if (response.status === 409) deletionConflict = true;
        if (response.status !== 409) setPendingMediaCleanup(asset);
        throw new Error(result.error || (response.status === 409 ? "The project changed in another session. Reload it before deleting this media." : "Media could not be deleted; retry storage cleanup."));
      }
      setPendingMediaCleanup(null);
      setMediaDeleteError("");
      setAssets((current) => current.filter((item) => item.id !== mediaId));
      removeLocalMedia(mediaId);
    } catch (error) {
      if (projectDocumentSaved && !deletionConflict) setPendingMediaCleanup(asset);
      setMediaDeleteError(error instanceof Error ? error.message : "Media could not be deleted.");
    } finally {
      setDeletingMediaId("");
    }
  };

  const handleRequestTranscript = async (mediaId: string) => {
    if (requestingTranscriptId) return;
    setMediaTranscriptImportError("");
    setRequestingTranscriptId(mediaId);
    try {
      const response = await fetch(`/api/editor/projects/${projectId}/media`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "transcribe", mediaId }),
      });
      const result = await response.json().catch(() => ({})) as { status?: PreviewAsset["transcriptStatus"]; error?: string };
      if (!response.ok) throw new Error(result.error || "Transcription could not be requested.");
      const status = result.status === "ready" || result.status === "queued" || result.status === "processing" ? result.status : "queued";
      setAssets((current) => current.map((asset) => asset.id === mediaId ? { ...asset, transcriptStatus: status } : asset));
    } catch (error) {
      setAssets((current) => current.map((asset) => asset.id === mediaId ? { ...asset, transcriptStatus: "failed" } : asset));
      setMediaTranscriptImportError(error instanceof Error ? error.message : "Transcription could not be requested.");
    } finally {
      setRequestingTranscriptId("");
    }
  };

  const hasUnsavedEditorChanges = title !== lastSavedDraft.current.title || JSON.stringify(persistedDocumentFor(document)) !== JSON.stringify(lastSavedDraft.current.document);
  const hasCurrentEditorExport = !hasUnsavedEditorChanges && editorExport?.status === "completed" && editorExport.source_updated_at === expectedUpdatedAt.current && Boolean(editorExport.downloadUrl);

  const handleEditorExport = async () => {
    if (exportStarting || editorExport?.status === "queued" || editorExport?.status === "rendering") return;
    if (hasCurrentEditorExport && editorExport?.downloadUrl) {
      setExportStarting(true);
      try {
        const response = await fetch(`/api/editor/projects/${projectId}/export?exportId=${encodeURIComponent(editorExport.id)}`, { cache: "no-store" });
        const result = await response.json().catch(() => ({})) as { export?: EditorExportJob | null; downloadUrl?: string | null; error?: string };
        if (!response.ok || !result.downloadUrl) throw new Error(result.error || "The download link could not be refreshed.");
        setEditorExport({ ...editorExport, ...result.export, downloadUrl: result.downloadUrl });
        const link = window.document.createElement("a");
        link.href = result.downloadUrl;
        link.download = `${title.replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "") || "editor-video"}.mp4`;
        link.rel = "noreferrer";
        link.click();
      } catch (error) {
        setEditorExportError(error instanceof Error ? error.message : "The download link could not be refreshed.");
      } finally {
        setExportStarting(false);
      }
      return;
    }
    setExportStarting(true);
    setEditorExportError("");
    try {
      const saved = await flushPendingSave();
      if (!saved) throw new Error("Save the project changes before exporting.");
      const response = await fetch(`/api/editor/projects/${projectId}/export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: expectedUpdatedAt.current }),
      });
      const result = await response.json().catch(() => ({})) as { export?: EditorExportJob | null; downloadUrl?: string | null; error?: string };
      if (!response.ok || !result.export) throw new Error(result.error || "Could not start the editor export.");
      setEditorExport({ ...result.export, downloadUrl: result.downloadUrl ?? null });
    } catch (error) {
      setEditorExportError(error instanceof Error ? error.message : "Could not start the editor export.");
    } finally {
      setExportStarting(false);
    }
  };

  const handleCancelEditorExport = async () => {
    if (!editorExport || cancellingExportIdRef.current || (editorExport.status !== "queued" && editorExport.status !== "rendering")) return;
    cancellingExportIdRef.current = editorExport.id;
    setCancellingExportId(editorExport.id);
    exportStatusRevision.current += 1;
    setEditorExportError("");
    try {
      const response = await fetch(`/api/editor/projects/${projectId}/export`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exportId: editorExport.id }),
      });
      const result = await response.json().catch(() => ({})) as { export?: EditorExportJob | null; downloadUrl?: string | null; error?: string };
      if (result.export) setEditorExport({ ...result.export, downloadUrl: result.downloadUrl ?? null });
      if (!response.ok) throw new Error(result.error || "Could not cancel the editor export.");
      if (!result.export || result.export.status === "queued" || result.export.status === "rendering") {
        const statusResponse = await fetch(`/api/editor/projects/${projectId}/export?exportId=${encodeURIComponent(editorExport.id)}`, { cache: "no-store" });
        const latest = await statusResponse.json().catch(() => ({})) as { export?: EditorExportJob | null; downloadUrl?: string | null };
        if (statusResponse.ok && latest.export) setEditorExport({ ...latest.export, downloadUrl: latest.downloadUrl ?? null });
      }
    } catch (error) {
      setEditorExportError(error instanceof Error ? error.message : "Could not cancel the editor export.");
    } finally {
      cancellingExportIdRef.current = "";
      exportStatusRevision.current += 1;
      setCancellingExportId("");
    }
  };

  const handleProjectsClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (uploading) {
      event.preventDefault();
      setUploadError("Wait for the media upload to finish before leaving this project.");
      return;
    }
    if (saveState === "saved" && !saveTimer.current) return;
    event.preventDefault();
    void flushPendingSave().then((saved) => {
      if (saved) router.push("/dashboard/projects");
    });
  };

  const retrySave = () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const draft = latestDraft.current;
    void save(draft.title, persistedDocumentFor(draft.document));
  };

  const downloadRecoveryDraft = () => {
    const draft = latestDraft.current;
    const recovery = {
      title: draft.title,
      document: persistedDocumentFor(draft.document),
      savedAt: new Date().toISOString(),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(recovery, null, 2)], { type: "application/json" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = `${draft.title.trim().replace(/[^a-z0-9-_]+/gi, "-").slice(0, 60) || "editor-project"}-recovery.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saveState === "saved") return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [saveState]);

  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const persistedDocument = persistedDocumentFor(document);
    if (saveConflict.current) return;
    if (title === lastSavedDraft.current.title && JSON.stringify(persistedDocument) === JSON.stringify(lastSavedDraft.current.document)) {
      setSaveState((current) => current === "saved" ? current : "saved");
      setSaveError((current) => current ? "" : current);
      return;
    }
    setSaveState((current) => current === "saving" ? current : "saving");
    setSaveError((current) => current ? "" : current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void save(title, persistedDocument);
    }, 700);
    return () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    };
  }, [title, document, saveCycle, save, persistedDocumentFor]);

  useEffect(() => {
    if (!hasActiveClaudeKey) return;
    let stopped = false;
    const sync = async () => {
      try {
        const response = await fetch(`/api/editor/projects/${projectId}`, { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json() as { project?: { title: string; document: unknown; updated_at: string } };
        const remote = result.project;
        if (stopped || !remote || remote.updated_at === expectedUpdatedAt.current) return;
        if (saveState === "saving") return;
        const latest = latestDraft.current;
        const dirty = Boolean(saveTimer.current) || latest.title !== lastSavedDraft.current.title ||
          JSON.stringify(persistedDocumentFor(latest.document)) !== JSON.stringify(lastSavedDraft.current.document);
        if (dirty || saveConflict.current) {
          saveConflict.current = true;
          setSaveError("Claude changed this project while you had local edits. Download a recovery draft before reloading to avoid losing either version.");
          setSaveState("conflict");
          return;
        }
        const nextDocument = normalizeEditorDocument(remote.document);
        const mediaResponse = await fetch(`/api/editor/projects/${projectId}/media?list=1`, { cache: "no-store" });
        if (!mediaResponse.ok) return;
        const mediaResult = await mediaResponse.json() as { assets?: PreviewAsset[] };
        if (stopped || !Array.isArray(mediaResult.assets)) return;
        historyRef.current = { past: [...historyRef.current.past, documentRef.current].slice(-50), future: [] };
        documentRef.current = nextDocument;
        latestDraft.current = { title: remote.title, document: nextDocument };
        lastSavedDraft.current = { title: remote.title, document: nextDocument };
        expectedUpdatedAt.current = remote.updated_at;
        setTitle(remote.title);
        setDocumentState(nextDocument);
        setAssets(mediaResult.assets);
        setHistoryState({ canUndo: true, canRedo: false });
        setSaveState("saved");
        setSaveError("");
      } catch { /* MCP sync is best-effort; normal editor saves continue independently. */ }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 2500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [hasActiveClaudeKey, projectId, persistedDocumentFor, saveState]);

  useEffect(() => {
    if (!hasActiveClaudeKey) return;
    let stopped = false;
    let polling = false;
    const syncDraftPreview = async () => {
      if (polling) return;
      polling = true;
      try {
        const response = await fetch(`/api/editor/projects/${projectId}/agent-drafts`, { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json() as { draft?: { id?: string; updated_at?: string; hasConflict?: boolean; proposedDocument?: unknown } | null };
        if (stopped) return;
        const nextDocument = result.draft && !result.draft.hasConflict && result.draft.proposedDocument
          ? normalizeEditorDocument(result.draft.proposedDocument)
          : null;
        if (result.draft?.id && result.draft.updated_at && nextDocument) {
          const hasUnloadedMedia = nextDocument.assets.some((asset) => !assets.some((loaded) => loaded.id === asset.id));
          const refreshKey = `${result.draft.id}:${result.draft.updated_at}`;
          if (hasUnloadedMedia && pendingDraftMediaRefresh.current !== refreshKey) {
            pendingDraftMediaRefresh.current = refreshKey;
            const mediaResponse = await fetch(`/api/editor/projects/${projectId}/media?list=1`, { cache: "no-store" });
            if (!mediaResponse.ok) {
              pendingDraftMediaRefresh.current = "";
              return;
            }
            const mediaResult = await mediaResponse.json() as { assets?: PreviewAsset[] };
            if (!stopped && Array.isArray(mediaResult.assets)) setAssets(mediaResult.assets);
          }
        } else {
          pendingDraftMediaRefresh.current = "";
        }
        setPendingDraftDocument((current) => JSON.stringify(current) === JSON.stringify(nextDocument) ? current : nextDocument);
      } catch { /* A later poll will refresh the pending MCP preview. */ }
      finally { polling = false; }
    };
    void syncDraftPreview();
    const timer = window.setInterval(() => void syncDraftPreview(), 2500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [assets, hasActiveClaudeKey, projectId]);

  const onUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    setUploading(true);
    setUploadError("");
    try {
      for (const file of files) {
        let pendingAssetId: string | null = null;
        let nextSelectionId: string | null = null;
        try {
        const metadata = await inspectEditorFile(file, fps);
        const contactSheetPromise = metadata.kind === "video" ? createEditorContactSheet(file) : Promise.resolve(undefined);
        const contentType = metadata.contentType || editorContentType(file);
        const signResponse = await fetch(`/api/editor/projects/${projectId}/media`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sign", name: file.name, contentType, size: file.size }),
        });
        const signed = await signResponse.json();
        if (!signResponse.ok) throw new Error(signed.error || "Could not prepare this upload.");
        const durationInFrames = metadata.durationInFrames;
        const optimisticAsset: PreviewAsset = {
          id: signed.assetId,
          name: file.name,
          key: signed.key,
          contentType,
          size: file.size,
          durationInFrames,
          width: metadata.width,
          height: metadata.height,
          thumbnailDataUrl: metadata.thumbnailDataUrl,
          createdAt: new Date().toISOString(),
          previewUrl: "",
        };
        const optimisticClip: EditorClip | null = metadata.kind === "video" ? {
          id: crypto.randomUUID(),
          assetId: signed.assetId,
          trackId: "video-1",
          startFrame: 0,
          trimStartFrame: 0,
          durationInFrames,
        } : null;
        pendingUploadIds.current.add(signed.assetId);
        pendingAssetId = signed.assetId;
        optimisticAsset.previewUrl = addLocalMedia(signed.assetId, file);
        setAssets((current) => [...current, optimisticAsset]);
        setDocument((current) => {
          const assetRecord = { id: optimisticAsset.id, name: optimisticAsset.name, key: optimisticAsset.key, contentType: optimisticAsset.contentType, size: optimisticAsset.size, durationInFrames, width: optimisticAsset.width, height: optimisticAsset.height, thumbnailDataUrl: optimisticAsset.thumbnailDataUrl, createdAt: optimisticAsset.createdAt };
          if (!optimisticClip) return { ...current, assets: [...current.assets, assetRecord] };
          const track = current.tracks.find((item) => item.kind === "video") ?? { id: "video-1", name: "Video 1", kind: "video" as const };
          const startFrame = current.clips.filter((clip) => clip.trackId === track.id).reduce((end, clip) => Math.max(end, clip.startFrame + clip.durationInFrames), 0);
          return {
            ...current,
            assets: [...current.assets, assetRecord],
            tracks: current.tracks.some((item) => item.id === track.id) ? current.tracks : [...current.tracks, track],
            clips: [...current.clips, { ...optimisticClip, trackId: track.id, startFrame }],
          };
        });
        if (optimisticClip) { setSelectedClipId(optimisticClip.id); nextSelectionId = optimisticClip.id; }

        const putResponse = await fetch(signed.uploadUrl, { method: "PUT", headers: { "Content-Type": contentType }, body: file });
        if (!putResponse.ok) throw new Error(`Upload failed for ${file.name}. Check your storage CORS settings and try again.`);
        const contactSheetDataUrl = await contactSheetPromise;
        const completeResponse = await fetch(`/api/editor/projects/${projectId}/media`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "complete", assetId: signed.assetId, key: signed.key, name: file.name, contentType, size: file.size, durationInFrames, width: metadata.width, height: metadata.height, thumbnailDataUrl: metadata.thumbnailDataUrl, contactSheetDataUrl }),
        });
        const completed = await completeResponse.json();
        if (!completeResponse.ok) throw new Error(completed.error || "Could not add the uploaded media to the project.");
        const newAsset = completed.asset as PreviewAsset;
        const newClip = completed.clip as EditorClip | undefined;
        pendingUploadIds.current.delete(newAsset.id);
        pendingAssetId = null;
        const clipWasRemovedDuringUpload = nextSelectionId !== null && deletedPendingClipIds.current.has(nextSelectionId);
        if (nextSelectionId) deletedPendingClipIds.current.delete(nextSelectionId);
        setAssets((current) => current.map((asset) => asset.id === newAsset.id ? newAsset : asset));
        setDocument((current) => {
          const optimistic = current.clips.find((clip) => clip.assetId === newAsset.id);
          const committedClip = newClip ? optimistic
            ? { ...newClip, trackId: optimistic.trackId, startFrame: optimistic.startFrame, trimStartFrame: optimistic.trimStartFrame, durationInFrames: optimistic.durationInFrames }
            : newClip : undefined;
          return {
            ...current,
            assets: current.assets.map((asset) => asset.id === newAsset.id ? { id: newAsset.id, name: newAsset.name, key: newAsset.key, contentType: newAsset.contentType, size: newAsset.size, durationInFrames: newAsset.durationInFrames, width: newAsset.width, height: newAsset.height, thumbnailDataUrl: newAsset.thumbnailDataUrl, createdAt: newAsset.createdAt } : asset),
            clips: committedClip ? current.clips.map((clip) => clip.assetId === newAsset.id ? committedClip : clip) : current.clips,
          };
        });
        if (newClip && !clipWasRemovedDuringUpload) setSelectedClipId(newClip.id);
        } catch (error) {
          if (pendingAssetId) {
            pendingUploadIds.current.delete(pendingAssetId);
            if (nextSelectionId) deletedPendingClipIds.current.delete(nextSelectionId);
            removeLocalMedia(pendingAssetId);
            setAssets((current) => current.filter((asset) => asset.id !== pendingAssetId));
            setDocument((current) => ({ ...current, assets: current.assets.filter((asset) => asset.id !== pendingAssetId), clips: current.clips.filter((clip) => clip.assetId !== pendingAssetId) }));
            setSelectedClipId((current) => current === nextSelectionId ? (document.clips.find((clip) => clip.assetId !== pendingAssetId)?.id ?? "") : current);
          }
          throw error;
        }
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "The media could not be uploaded.");
    } finally {
      setUploading(false);
    }
  };

  const togglePlayback = () => {
    const player = playerRef.current;
    if (!player || !hasPreviewContent) return;
    setPlaybackError("");
    if (playing || player.isPlaying()) player.pause();
    else {
      if (playheadFrame >= totalFrames - 1) player.seekTo(0);
      player.play();
    }
  };
  const removeClip = (clip: EditorClip) => {
    if (pendingUploadIds.current.has(clip.assetId)) deletedPendingClipIds.current.add(clip.id);
    setDocument((current) => ({ ...current, clips: current.clips.filter((item) => item.id !== clip.id) }));
    if (activeClipId === clip.id) {
      playerRef.current?.pause();
      setPlaying(false);
      const nextClip = document.clips.find((item) => item.id !== clip.id);
      setSelectedClipId(nextClip?.id || "");
      const nextFrame = nextClip?.startFrame ?? 0;
      setPlayheadFrame(nextFrame);
      playerRef.current?.seekTo(nextFrame);
    }
  };
  const updateClip = (clipId: string, patch: Partial<EditorClip>) => {
    setDocument((current) => ({ ...current, clips: current.clips.map((clip) => clip.id === clipId ? { ...clip, ...patch } : clip) }));
  };
  const replaceClipAsset = (clipId: string, assetId: string) => {
    const nextAsset = assets.find((asset) => asset.id === assetId);
    const clip = document.clips.find((item) => item.id === clipId);
    if (!nextAsset || !clip) return;
    const isAudioTrack = document.tracks.find((track) => track.id === clip.trackId)?.kind === "audio";
    if ((editorAssetKind(nextAsset) === "audio") !== isAudioTrack) return;
    updateClip(clipId, { assetId, trimStartFrame: 0, durationInFrames: Math.max(1, Math.min(clip.durationInFrames, Math.floor(nextAsset.durationInFrames / (clip.playbackRate ?? 1)))) });
  };
  const duplicateSelectedClip = () => {
    if (!selectedClip) return;
    const duplicateId = crypto.randomUUID();
    const startFrame = nearestOpenStart(document.clips, selectedClip.trackId, selectedClip.durationInFrames, selectedClip.startFrame + selectedClip.durationInFrames);
    const duplicate = { ...selectedClip, id: duplicateId, startFrame };
    setDocument((current) => ({ ...current, clips: [...current.clips, duplicate] }));
    setSelectedClipId(duplicateId);
    setPlayheadFrame(startFrame);
    playerRef.current?.seekTo(startFrame);
  };
  const duplicateSelectedOverlay = () => {
    if (!selectedOverlay) return;
    const duplicateId = crypto.randomUUID();
    const startFrame = selectedOverlay.startFrame + selectedOverlay.durationInFrames;
    setDocument((current) => ({ ...current, overlays: [...current.overlays, { ...selectedOverlay, id: duplicateId, name: `${selectedOverlay.name} copy`, startFrame }] }));
    setSelectedOverlayId(duplicateId);
    setPlayheadFrame(startFrame);
    playerRef.current?.seekTo(startFrame);
  };
  const projectTime = Math.min(totalDuration, editorFrameToSeconds(playheadFrame, fps));
  const addTextOverlay = (preset: TextPreset) => {
    const overlay = createOverlay(preset, "text", editorSecondsToFrame(projectTime, fps), fps);
    setDocument((current) => ({ ...current, overlays: [...current.overlays, overlay] }));
    setSelectedOverlayId(overlay.id);
  };
  const addElementOverlay = (preset: ElementPreset) => {
    const overlay = createOverlay(preset, preset.kind, editorSecondsToFrame(projectTime, fps), fps);
    setDocument((current) => ({ ...current, overlays: [...current.overlays, overlay] }));
    setSelectedOverlayId(overlay.id);
  };
  const importCaptions = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setCaptionImportError("");
    try {
      const parsed = parseTimedCaptions(await file.text());
      if (!parsed.length) throw new Error("No valid SRT or WebVTT caption cues were found.");
      const preset = ELEMENT_PRESETS.find((item) => item.elementId === "kinetic-caption");
      if (!preset) throw new Error("Caption styles are unavailable.");
      const overlays = parsed.map((cue) => {
        const startFrame = editorSecondsToFrame(cue.startMs / 1000, fps);
        const durationInFrames = Math.max(1, editorSecondsToFrame((cue.endMs - cue.startMs) / 1000, fps));
        return { ...createOverlay({ ...preset, text: cue.text, seconds: editorFrameToSeconds(durationInFrames, fps) }, "caption", startFrame, fps), durationInFrames };
      });
      setDocument((current) => ({ ...current, overlays: [...current.overlays, ...overlays] }));
      setSelectedOverlayId(overlays[0]?.id ?? "");
      setActivePanel("elements");
    } catch (error) {
      setCaptionImportError(error instanceof Error ? error.message : "Could not import this caption file.");
    }
  };
  const importMediaTranscript = async (mediaId: string, file: File) => {
    setMediaTranscriptImportError("");
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("Transcript files must be 2 MB or smaller.");
      const cues = parseTimedCaptions(await file.text());
      const transcript = cues.flatMap((cue) => {
        const words = cue.text.split(/\s+/).filter(Boolean);
        const cueStart = cue.startMs / 1000;
        const cueEnd = cue.endMs / 1000;
        const wordDuration = (cueEnd - cueStart) / Math.max(1, words.length);
        return words.map((word, index) => ({ start: cueStart + index * wordDuration, end: cueStart + (index + 1) * wordDuration, word }));
      });
      if (!transcript.length) throw new Error("No valid timed words were found in this SRT or WebVTT file.");
      if (transcript.length > 20_000) throw new Error("Transcript files can contain up to 20,000 words.");
      const response = await fetch(`/api/editor/projects/${projectId}/media`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save-transcript", mediaId, transcript }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "The transcript could not be saved to this media item.");
      setAssets((current) => current.map((asset) => asset.id === mediaId ? { ...asset, transcriptStatus: "ready" } : asset));
    } catch (error) {
      setMediaTranscriptImportError(error instanceof Error ? error.message : "The transcript could not be imported.");
    }
  };
  const selectOverlay = (overlayId: string) => {
    const overlay = document.overlays.find((item) => item.id === overlayId);
    setSelectedOverlayId(overlayId);
    setSelectedClipId("");
    setInspectorTab("style");
    if (overlay) setActivePanel(overlay.kind === "text" ? "text" : "elements");
    if (overlay) {
      setPlayheadFrame(overlay.startFrame);
      playerRef.current?.seekTo(overlay.startFrame);
    }
  };
  const selectClip = (clipId: string) => {
    setSelectedClipId(clipId);
    setSelectedOverlayId("");
    setInspectorTab("style");
    const clip = document.clips.find((item) => item.id === clipId);
    if (clip) {
      setPlayheadFrame(clip.startFrame);
      playerRef.current?.seekTo(clip.startFrame);
    }
  };
  const updateOverlay = (overlayId: string, patch: Partial<EditorOverlay>) => {
    setDocument((current) => ({ ...current, overlays: current.overlays.map((overlay) => {
      if (overlay.id !== overlayId) return overlay;
      const updated = { ...overlay, ...patch };
      if (typeof patch.text === "string" && updated.kind === "caption") updated.captions = captionCues(updated.text, updated.durationInFrames, fps);
      return updated;
    }) }));
  };
  const applyCaptionStyle = (overlayId: string, preset: ElementPreset) => {
    setDocument((current) => ({ ...current, overlays: current.overlays.map((overlay) => overlay.id === overlayId ? {
      ...overlay, elementId: preset.elementId, name: preset.name, subtitle: preset.subtitle,
      fontFamily: preset.fontFamily, fontSize: preset.fontSize, fontWeight: preset.fontWeight,
      color: preset.color, accentColor: preset.accentColor, backgroundColor: preset.backgroundColor,
      align: preset.align, placement: preset.placement,
    } : overlay) }));
  };
  const deleteOverlay = (overlayId: string) => {
    setDocument((current) => ({ ...current, overlays: current.overlays.filter((overlay) => overlay.id !== overlayId) }));
    setSelectedOverlayId((current) => current === overlayId ? "" : current);
    setSelectedClipId((current) => selectedOverlayId === overlayId ? "" : current);
  };
  const moveOverlay = (overlayId: string, startFrame: number) => updateOverlay(overlayId, { startFrame });
  const moveOverlayLayer = (overlayId: string, direction: "up" | "down") => setDocument((current) => ({ ...current, overlays: moveEditorOverlayLayer(current.overlays, overlayId, direction) }));
  const moveOverlayOnCanvas = (overlayId: string, position: EditorOverlayPosition) => updateOverlay(overlayId, { position });
  const moveClipOnCanvas = (clipId: string, transform: NonNullable<EditorClip["transform"]>) => updateClip(clipId, { transform });
  const seekTimeline = (frame: number) => {
    const ordered = [...document.clips].sort((a, b) => a.startFrame - b.startFrame);
    const target = ordered.find((clip) => frame >= clip.startFrame && frame < clip.startFrame + clip.durationInFrames)
      ?? ordered.reduce<EditorClip | undefined>((closest, clip) => {
        if (!closest) return clip;
        const distance = Math.min(Math.abs(frame - clip.startFrame), Math.abs(frame - (clip.startFrame + clip.durationInFrames)));
        const closestDistance = Math.min(Math.abs(frame - closest.startFrame), Math.abs(frame - (closest.startFrame + closest.durationInFrames)));
        return distance < closestDistance ? clip : closest;
      }, undefined)
      ?? selectedClip;
    const safeFrame = Math.max(0, Math.min(totalFrames - 1, Math.round(frame)));
    if (target) setSelectedClipId(target.id);
    setPlayheadFrame(safeFrame);
    playerRef.current?.seekTo(safeFrame);
  };
  const nearestOpenStart = (clips: EditorClip[], trackId: string, duration: number, requested: number, excludeId?: string) => {
    const intervals = clips.filter((clip) => clip.trackId === trackId && clip.id !== excludeId).map((clip) => ({ start: clip.startFrame, end: clip.startFrame + clip.durationInFrames })).sort((a, b) => a.start - b.start);
    const gaps: Array<{ start: number; end: number }> = [];
    let cursor = 0;
    for (const interval of intervals) {
      if (interval.start >= cursor) gaps.push({ start: cursor, end: interval.start });
      cursor = Math.max(cursor, interval.end);
    }
    gaps.push({ start: cursor, end: Number.POSITIVE_INFINITY });
    return gaps.reduce((best, gap) => {
      const latestStart = gap.end - duration;
      if (latestStart < gap.start) return best;
      const candidate = Math.max(gap.start, Math.min(latestStart, requested));
      return best === null || Math.abs(candidate - requested) < Math.abs(best - requested) ? candidate : best;
    }, null as number | null) ?? Math.max(0, requested);
  };
  const addClipToTimeline = (assetId: string, requestedTrackId?: string, requestedStart?: number) => {
    const asset = assets.find((item) => item.id === assetId);
    if (!asset || asset.durationInFrames < 1) return;
    const clipId = crypto.randomUUID();
    const assetRecord = { id: asset.id, name: asset.name, key: asset.key, contentType: asset.contentType, size: asset.size, durationInFrames: asset.durationInFrames, width: asset.width, height: asset.height, thumbnailDataUrl: asset.thumbnailDataUrl, createdAt: asset.createdAt };
    setDocument((current) => {
      const assetKind = editorAssetKind(asset);
      const trackKind = assetKind === "audio" ? "audio" : "video";
      const compatibleTracks = current.tracks.filter((track) => track.kind === trackKind);
      const requestedTrack = requestedTrackId ? compatibleTracks.find((item) => item.id === requestedTrackId) : undefined;
      const selected = current.clips.find((item) => item.id === currentSelectedClipId);
      const selectedTrack = selected ? compatibleTracks.find((track) => track.id === selected.trackId) : undefined;
      const track = requestedTrack ?? selectedTrack ?? compatibleTracks[0] ?? { id: trackKind === "audio" ? "audio-1" : "video-1", name: trackKind === "audio" ? "Audio 1" : "Video 1", kind: trackKind };
      const isInsertAfterSelection = requestedStart === undefined && !!selected && !!selectedTrack;
      const start = requestedStart ?? (isInsertAfterSelection
        ? (selected?.startFrame ?? 0) + (selected?.durationInFrames ?? 0)
        : Math.max(0, ...current.clips.filter((clip) => clip.trackId === track.id).map((clip) => clip.startFrame + clip.durationInFrames)));
      const nextStart = isInsertAfterSelection ? start : nearestOpenStart(current.clips, track.id, asset.durationInFrames, start);
      const clip: EditorClip = { id: clipId, assetId, trackId: track.id, startFrame: nextStart, trimStartFrame: 0, durationInFrames: asset.durationInFrames };
      const clips = current.clips.map((item) => isInsertAfterSelection && item.trackId === track.id && item.startFrame >= nextStart
        ? { ...item, startFrame: item.startFrame + asset.durationInFrames }
        : item);
      const overlays = isInsertAfterSelection ? current.overlays.map((overlay) => overlay.startFrame >= nextStart
        ? { ...overlay, startFrame: overlay.startFrame + asset.durationInFrames }
        : overlay) : current.overlays;
      return { ...current, assets: current.assets.some((item) => item.id === assetId) ? current.assets : [...current.assets, assetRecord], tracks: current.tracks.some((item) => item.id === track.id) ? current.tracks : [...current.tracks, track], clips: [...clips, clip], overlays };
    });
    setSelectedClipId(clipId);
    setSelectedOverlayId("");
  };
  const addVideoTrack = () => {
    setDocument((current) => {
      const base = current.tracks.length ? current.tracks : [{ id: "video-1", name: "Video 1", kind: "video" as const }];
      const count = base.filter((track) => track.kind === "video").length + 1;
      const next = { id: crypto.randomUUID(), name: `Video ${count}`, kind: "video" as const };
      return { ...current, tracks: [...base, next] };
    });
  };
  const addAudioTrack = () => {
    setDocument((current) => {
      const base = current.tracks.length ? current.tracks : [{ id: "video-1", name: "Video 1", kind: "video" as const }];
      const count = base.filter((track) => track.kind === "audio").length + 1;
      return { ...current, tracks: [...base, { id: crypto.randomUUID(), name: `Audio ${count}`, kind: "audio" as const }] };
    });
  };
  const moveTimelineClip = (clipId: string, startFrame: number, trackId: string) => {
    setDocument((current) => {
      const clip = current.clips.find((item) => item.id === clipId);
      const asset = clip && assets.find((item) => item.id === clip.assetId);
      const targetKind = asset && editorAssetKind(asset) === "audio" ? "audio" : "video";
      const targetTrack = current.tracks.find((track) => track.id === trackId && track.kind === targetKind);
      if (!clip || !targetTrack) return current;
      const safeStart = nearestOpenStart(current.clips, trackId, clip.durationInFrames, startFrame, clipId);
      return { ...current, clips: current.clips.map((item) => item.id === clipId ? { ...item, trackId, startFrame: safeStart } : item) };
    });
  };
  const trimTimelineClip = (clipId: string, trimStartFrame: number, durationInFrames: number, startFrame: number) => {
    setDocument((current) => {
      const clip = current.clips.find((item) => item.id === clipId);
      if (!clip) return current;
      const others = current.clips.filter((item) => item.trackId === clip.trackId && item.id !== clipId);
      const previousEnd = Math.max(0, ...others.filter((item) => item.startFrame + item.durationInFrames <= clip.startFrame).map((item) => item.startFrame + item.durationInFrames));
      const nextStart = Math.min(Number.POSITIVE_INFINITY, ...others.filter((item) => item.startFrame >= clip.startFrame + clip.durationInFrames).map((item) => item.startFrame));
      const latestStart = Number.isFinite(nextStart) ? Math.max(previousEnd, nextStart - 1) : Number.MAX_SAFE_INTEGER;
      const safeStart = Math.max(previousEnd, Math.min(latestStart, startFrame));
      const asset = assets.find((item) => item.id === clip.assetId);
      const playbackRate = clip.playbackRate ?? 1;
      const adjustedTrimStart = trimStartFrame + Math.round((safeStart - startFrame) * playbackRate);
      const safeTrim = Math.max(0, Math.min(adjustedTrimStart, (asset?.durationInFrames ?? Number.MAX_SAFE_INTEGER) - 1));
      const maxDurationBySource = Math.max(1, Math.floor(((asset?.durationInFrames ?? Number.MAX_SAFE_INTEGER) - safeTrim) / playbackRate));
      const maxDurationByTrack = Number.isFinite(nextStart) ? Math.max(1, nextStart - safeStart) : Number.MAX_SAFE_INTEGER;
      const safeDuration = Math.max(1, Math.min(durationInFrames, maxDurationBySource, maxDurationByTrack));
      return { ...current, clips: current.clips.map((item) => item.id === clipId ? { ...item, trimStartFrame: safeTrim, durationInFrames: safeDuration, startFrame: safeStart } : item) };
    });
  };

  const setFormat = (format: EditorDocument["format"]) => {
    const frame = format === "9:16" ? { width: 1080, height: 1920 } : format === "1:1" ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 };
    setDocument((current) => ({ ...current, format, frame: { ...frame, fps: current.frame.fps } }));
  };
  const selectAdjacentClip = (direction: -1 | 1) => {
    const index = document.clips.findIndex((clip) => clip.id === selectedClip?.id);
    const next = document.clips[index + direction];
    if (next) {
      setSelectedClipId(next.id);
      setSelectedOverlayId("");
      setPlayheadFrame(next.startFrame);
      playerRef.current?.seekTo(next.startFrame);
    }
  };
  const splitClip = () => {
    if (!selectedClip || !selectedAsset) return;
    const splitFrames = editorSecondsToFrame(currentTime, fps);
    if (splitFrames < 1 || splitFrames >= selectedClip.durationInFrames) return;
    const nextClip: EditorClip = {
      ...selectedClip,
      id: crypto.randomUUID(),
      startFrame: selectedClip.startFrame + splitFrames,
      trimStartFrame: selectedClip.trimStartFrame + Math.round(splitFrames * (selectedClip.playbackRate ?? 1)),
      durationInFrames: selectedClip.durationInFrames - splitFrames,
    };
    setDocument((current) => ({ ...current, clips: current.clips.flatMap((clip) => clip.id === selectedClip.id ? [{ ...clip, durationInFrames: splitFrames }, nextClip] : [clip]) }));
    setSelectedClipId(nextClip.id);
    const nextFrame = selectedClip.startFrame + splitFrames;
    setPlayheadFrame(nextFrame);
    playerRef.current?.seekTo(nextFrame);
  };
  const browseTabs: PanelTab<EditorPanel>[] = [
    { value: "media", label: "Media", icon: Film, content: <MediaPanel assets={assets} clips={document.clips} selectedClipId={currentSelectedClipId} fps={fps} uploading={uploading} uploadError={uploadError} mediaDeleteError={mediaDeleteError} pendingDeleteMediaName={pendingMediaCleanup?.id ?? ""} deletingMediaId={deletingMediaId} requestingTranscriptId={requestingTranscriptId} transcriptImportError={mediaTranscriptImportError} fileInput={fileInput} onUpload={onUpload} onImportTranscript={importMediaTranscript} onRequestTranscript={handleRequestTranscript} onDeleteMedia={handleDeleteMedia} onRetryDelete={(mediaId) => handleDeleteMedia(mediaId, true)} onAddClip={addClipToTimeline} onSelectClip={selectClip} onRemoveClip={(clipId) => { const clip = document.clips.find((item) => item.id === clipId); if (clip) removeClip(clip); }} /> },
    { value: "text", label: "Text", icon: Type, content: <TextPanel onAdd={addTextOverlay} /> },
    { value: "elements", label: "Elements", icon: Shapes, content: <ElementsPanel error={captionImportError} captionInput={captionInput} onCaptionImport={importCaptions} onAdd={addElementOverlay} /> },
    { value: "claude", label: "Claude", icon: Bot, content: <ClaudePanel projectId={projectId} selectedClipId={currentSelectedClipId} selectedOverlayId={currentSelectedOverlayId} active={activePanel === "claude"} onKeyAvailabilityChange={handleClaudeKeyAvailabilityChange} onPendingDraftDocumentChange={handlePendingDraftDocumentChange} /> },
  ];
  return <main className={`editor-shell ${darkCanvas ? "editor-theme-dark" : "editor-theme-light"}`}>
    <header className="editor-topbar">
      <div className="editor-title-area"><Link href="/dashboard/projects" className="editor-projects-link" onClick={handleProjectsClick}><ArrowLeft size={16} /> Projects</Link><Input className="editor-title-input" aria-label="Project name" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} /><span className={`editor-save-status is-${saveState}`} aria-live="polite" title={saveError}><i />{saveState === "saving" ? "Saving..." : saveState === "error" ? "Save failed" : saveState === "conflict" ? "Save conflict" : "Saved"}</span>{saveState === "error" && <Button className="editor-save-action" type="button" variant="outline" size="sm" onClick={retrySave}>Retry</Button>}{saveState === "conflict" && <Button className="editor-save-action" type="button" variant="outline" size="sm" onClick={downloadRecoveryDraft}>Download draft</Button>}</div>
      <div className="editor-header-actions">
        <Button variant="ghost" size="icon-lg" className="editor-icon-button" type="button" aria-label="Toggle theme" onClick={() => setDarkCanvas((current) => !current)}>{darkCanvas ? <Sun size={19} /> : <Moon size={19} />}</Button>
        <Crop size={18} className="editor-header-crop" />
        <Select value={document.format} onValueChange={(value) => { if (value) setFormat(value as EditorDocument["format"]); }}>
          <SelectTrigger className="editor-format-select" aria-label="Canvas aspect ratio"><SelectValue /></SelectTrigger>
          <SelectContent align="end"><SelectItem value="9:16">9:16 - Vertical</SelectItem><SelectItem value="16:9">16:9 - Landscape</SelectItem><SelectItem value="1:1">1:1 - Square</SelectItem></SelectContent>
        </Select>
        <div className="editor-export-group">
          <Button type="button" className="editor-export-button" title={hasCurrentEditorExport ? "Download this completed export again at no extra cost." : "Export the first 70 seconds for 100 credits."} disabled={exportStarting || editorExport?.status === "queued" || editorExport?.status === "rendering"} onClick={() => void handleEditorExport()}>
            {exportStarting || editorExport?.status === "queued" || editorExport?.status === "rendering" ? <LoaderCircle className="animate-spin" size={17} /> : <Upload size={17} />}
            {exportStarting ? "Starting..." : editorExport?.status === "queued" || editorExport?.status === "rendering" ? `Rendering ${editorExport.progress}%` : hasCurrentEditorExport ? "Download MP4" : "Export MP4"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger className="editor-export-menu" aria-label="Export options"><ChevronDown size={16} /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="editor-export-menu-content">
              {editorExportError ? <DropdownMenuItem disabled>{editorExportError}</DropdownMenuItem>
                : editorExport?.status === "failed" ? <DropdownMenuItem disabled>{editorExport.error || "The last export failed. Start another export to retry."}</DropdownMenuItem>
                  : editorExport?.status === "cancelled" ? <DropdownMenuItem disabled>{editorExport.error || "Export cancelled. Credits reserved for it were refunded."}</DropdownMenuItem>
                    : editorExport?.status === "queued" || editorExport?.status === "rendering" ? <><DropdownMenuItem disabled>Export is {cancellingExportId === editorExport.id ? "cancelling" : editorExport.status}: {editorExport.progress}%</DropdownMenuItem><DropdownMenuItem disabled={cancellingExportId === editorExport.id} variant="destructive" onClick={() => void handleCancelEditorExport()}><CircleStop size={14} />{cancellingExportId === editorExport.id ? "Cancelling export…" : "Cancel render · refund 100 credits"}</DropdownMenuItem></>
                    : <DropdownMenuItem disabled>New render: 100 credits, first 70 seconds. Remotion and HyperFrames layers are combined. Re-downloads are free.</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>

    <section className="editor-reference-layout has-wide-panel">
      <LeftPanel
        selectedOverlay={selectedOverlay}
        selectedClip={selectedClip}
        selectedAsset={selectedAsset}
        assets={assets}
        fps={fps}
        inspectorTab={inspectorTab}
        onInspectorTabChange={setInspectorTab}
        activePanel={activePanel}
        onActivePanelChange={(tab) => setActivePanel(tab)}
        browseTabs={browseTabs}
        onDuplicateClip={duplicateSelectedClip}
        onDeleteClip={() => { if (selectedClip) removeClip(selectedClip); }}
        onUpdateClip={(patch) => { if (selectedClip) updateClip(selectedClip.id, patch); }}
        onReplaceAsset={(assetId) => { if (selectedClip) replaceClipAsset(selectedClip.id, assetId); }}
        onDuplicateOverlay={duplicateSelectedOverlay}
        onDeleteOverlay={() => { if (selectedOverlay) deleteOverlay(selectedOverlay.id); }}
        onUpdateOverlay={(patch) => { if (selectedOverlay) updateOverlay(selectedOverlay.id, patch); }}
        onOverlayStyleChange={(preset) => { if (selectedOverlay) applyCaptionStyle(selectedOverlay.id, preset); }}
      />

      <div className="editor-canvas-column">
        <div className="editor-canvas-stage">
          <div className="editor-canvas-grid" onClick={(event) => { const target = event.target; if (target === event.currentTarget || target instanceof HTMLElement && target.classList.contains("editor-canvas-frame")) { setSelectedOverlayId(""); setSelectedClipId(""); } }}>
            <div className={`editor-canvas-frame ${selectedClip && !selectedOverlay ? "has-selected-clip" : ""}`} style={{ aspectRatio: `${previewDocument.frame.width} / ${previewDocument.frame.height}`, width: previewDocument.format === "9:16" || previewDocument.format === "1:1" ? "auto" : "min(78%, 1000px)", height: previewDocument.format === "9:16" || previewDocument.format === "1:1" ? "min(94%, 780px)" : "auto", transform: `scale(${zoom / 0.36})` }}>
              {hasPreviewContent ? <>
                <EditorHyperframesPlayer
                  ref={playerRef}
                  projectId={projectId}
                  document={hyperframesDocument}
                  overlayIds={needsSeparateLanes ? mediaOnlyOverlayIds : undefined}
                  includeMedia
                  syncFrame={playheadFrame}
                  onFrame={onPlayerFrame}
                  onPlayingChange={setPlaying}
                  onError={(message) => { setPlaybackError(message); setBuffering(false); }}
                />
                {needsSeparateLanes && animationRenderGroups.map((lane, laneIndex) => {
                  const { overlayIds } = lane;
                  if (lane.engine === "remotion") {
                    return <div key={`remotion-${laneIndex}`} style={{ position: "absolute", inset: 0, zIndex: laneIndex + 1, pointerEvents: "none" }}>
                    <EditorRemotionLanePreview document={hyperframesDocument} assets={assets} overlayIds={overlayIds} currentFrame={playheadFrame} />
                    </div>;
                  }
                  return <div key={`hyperframes-${laneIndex}`} className="editor-hyperframes-animation-lane" style={{ position: "absolute", inset: 0, zIndex: laneIndex + 1, pointerEvents: "none" }}>
                    <EditorHyperframesPlayer
                      projectId={projectId}
                      document={hyperframesDocument}
                      overlayIds={overlayIds}
                      includeMedia={false}
                      transparentBackground
                      clockMaster={false}
                      syncFrame={playheadFrame}
                      showStatus={false}
                      onFrame={() => undefined}
                      onPlayingChange={() => undefined}
                      onError={(message) => { setPlaybackError(message); setBuffering(false); }}
                    />
                  </div>;
                })}
              </> : <div className="editor-preview-empty"><Video size={34} /><strong>Drop a video into your project</strong><span>Import media from the left panel to see your canvas.</span><button className="editor-import-button" type="button" onClick={() => { setActivePanel("media"); fileInput.current?.click(); }}><Upload size={15} /> Import video</button></div>}
              {selectedClip && selectedAsset && editorAssetKind(selectedAsset) !== "audio" && !selectedOverlay && <EditorClipTransform clip={selectedClip} selected currentFrame={playheadFrame} onSelect={selectClip} onUpdate={moveClipOnCanvas} />}
              {previewOverlays.map((overlay) => <EditorOverlayPreview key={overlay.id} overlay={overlay} assets={assets} currentFrame={playheadFrame} fps={fps} frameSize={previewDocument.frame} stackingOrder={overlayLayerOrder.get(overlay.id) ?? 0} selected={!pendingDraftDocument && currentSelectedOverlayId === overlay.id} onSelect={pendingDraftDocument ? () => undefined : selectOverlay} onMove={pendingDraftDocument ? () => undefined : moveOverlayOnCanvas} interactionOnly />)}
              {previewDocument.clips.length === 0 && animationLanes.length > 0 && <button type="button" className="editor-hyperframes-canvas-play" onClick={togglePlayback} aria-label={playing ? "Pause animation preview" : "Play animation preview"}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}<span>{playing ? "Pause preview" : "Preview animation"}</span></button>}
              {selectedOverlay?.kind === "caption" && document.format === "9:16" && <div className="editor-caption-safe-zone" aria-hidden="true"><span>Caption safe zone</span></div>}
            </div>
            {playbackError && <div role="alert" className="editor-playback-error">{playbackError}</div>}
            {buffering && !playbackError && <div className="editor-preview-buffering" role="status"><LoaderCircle size={18} /><span>Loading preview</span></div>}
            <div className="editor-canvas-zoom"><button type="button" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.2, value - 0.08))}><ZoomOut size={15} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(0.8, value + 0.08))}><ZoomIn size={15} /></button><span className="editor-zoom-separator" /><button type="button" onClick={() => setZoom(0.36)}>Fit</button></div>
          </div>
        </div>
        {showLayers && <div className="editor-layer-dock"><div className="editor-dock-heading"><strong>Layers</strong><span>{formatTime(totalDuration)} total</span><button type="button" onClick={() => setShowLayers(false)} aria-label="Close layers">Close</button></div><div className="editor-layer-track"><span><Video size={14} /> Video</span><div>{document.clips.map((clip) => { const asset = assets.find((item) => item.id === clip.assetId); if (!asset) return null; return <button key={clip.id} type="button" className={clip.id === selectedClipId ? "is-selected" : ""} onClick={() => selectClip(clip.id)} style={{ backgroundImage: `linear-gradient(90deg,#ff5b1a88,#ff5b1a88),url("${asset.previewUrl}")` }}>{asset.name} <small>{formatTime(clip.durationInFrames / fps)}</small></button>; })}</div></div>{selectedClip && selectedAsset && <div className="editor-trim-dock"><span>Trim</span><label>In <input type="number" min={0} max={Math.max(0, (selectedAsset.durationInFrames - Math.ceil(selectedClip.durationInFrames * (selectedClip.playbackRate ?? 1))) / fps)} step="0.1" value={(selectedClip.trimStartFrame / fps).toFixed(1)} onChange={(event) => { const nextStart = Math.max(0, Math.round(Number(event.target.value || 0) * fps)); setDocument((current) => ({ ...current, clips: current.clips.map((clip) => clip.id === selectedClip.id ? { ...clip, trimStartFrame: nextStart, durationInFrames: Math.max(1, Math.min(clip.durationInFrames, Math.floor((selectedAsset.durationInFrames - nextStart) / (selectedClip.playbackRate ?? 1)))) } : clip) })); }} /></label><label>Out <input type="number" min={(selectedClip.trimStartFrame + (selectedClip.playbackRate ?? 1)) / fps} max={selectedAsset.durationInFrames / fps} step="0.1" value={((selectedClip.trimStartFrame + selectedClip.durationInFrames * (selectedClip.playbackRate ?? 1)) / fps).toFixed(1)} onChange={(event) => { const endFrame = Math.max(selectedClip.trimStartFrame + 1, Math.min(selectedAsset.durationInFrames, Math.round(Number(event.target.value || 0) * fps))); setDocument((current) => ({ ...current, clips: current.clips.map((clip) => clip.id === selectedClip.id ? { ...clip, durationInFrames: Math.max(1, Math.round((endFrame - clip.trimStartFrame) / (clip.playbackRate ?? 1))) } : clip) })); }} /></label></div>}</div>}
      </div>
    </section>

    <footer className="editor-bottom-bar">
      <div className="editor-bottom-tools">
        <Button variant="default" size="icon-lg" className="editor-tool-select is-active" type="button" title="Select tool"><MousePointer2 size={17} /></Button>
        <Button variant="ghost" size="icon" type="button" title="Split selected clip at the playhead" disabled={!selectedClip || currentTime * fps < 1 || currentTime * fps >= (selectedClip?.durationInFrames ?? 0)} onClick={splitClip}><Scissors size={17} /></Button>
        <span />
        <Button variant="ghost" size="icon" type="button" title={selectedOverlay ? "Delete selected layer" : "Remove selected clip"} disabled={!selectedOverlay && !selectedClip} onClick={() => selectedOverlay ? deleteOverlay(selectedOverlay.id) : selectedClip && removeClip(selectedClip)}><Trash2 size={17} /></Button>
      </div>
      <div className="editor-transport">
        <span>{formatTime(projectTime)}.{Math.floor((currentTime % 1) * 10)}</span>
        <Button variant="ghost" size="icon" type="button" aria-label="Previous clip" onClick={() => selectAdjacentClip(-1)} disabled={!selectedClip || document.clips[0]?.id === selectedClip.id}><ChevronLeft size={18} /></Button>
        <Button variant="default" size="icon-lg" className="editor-transport-play" type="button" onClick={togglePlayback} disabled={!hasPreviewContent} title={document.clips.length === 0 && animationLanes.length > 0 ? "Play animation preview" : playing ? "Pause preview" : "Play preview"} aria-label={playing ? "Pause preview" : "Play preview"}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</Button>
        <Button variant="ghost" size="icon" type="button" aria-label="Next clip" onClick={() => selectAdjacentClip(1)} disabled={!selectedClip || document.clips.at(-1)?.id === selectedClip.id}><ChevronRight size={18} /></Button>
        <span>{formatTime(totalDuration)}.{Math.floor((totalDuration % 1) * 10)}</span>
      </div>
      <div className="editor-bottom-actions">
        <Button variant="ghost" size="icon" type="button" disabled={!historyState.canUndo} title="Undo (Ctrl/⌘ Z)" aria-label="Undo" onClick={undo}><Undo2 size={18} /></Button>
        <Button variant="ghost" size="icon" type="button" disabled={!historyState.canRedo} title="Redo (Ctrl/⌘ Shift Z)" aria-label="Redo" onClick={redo}><Redo2 size={18} /></Button>
        <span />
        <Button variant="ghost" size="icon-lg" className={!timelineCollapsed ? "is-active" : ""} type="button" title="Toggle timeline" aria-label="Toggle timeline" onClick={() => setTimelineCollapsed((current) => !current)}><Layers size={19} /></Button>
        <Button variant="ghost" size="icon" type="button" aria-label="Zoom timeline out" onClick={() => setTimelineZoom((value) => Math.max(16, value - 8))}><ZoomOut size={16} /></Button>
        <Slider aria-label="Timeline zoom" min={16} max={120} step={2} value={timelineZoom} onValueChange={setTimelineZoom} className="editor-bottom-zoom-slider" />
        <Button variant="ghost" size="icon" type="button" aria-label="Zoom timeline in" onClick={() => setTimelineZoom((value) => Math.min(120, value + 8))}><ZoomIn size={16} /></Button>
        <Button variant="ghost" size="icon" type="button" aria-label="Help" disabled><CircleHelp size={17} /></Button>
      </div>
    </footer>
<EditorTimeline document={document} assets={assets} selectedClipId={currentSelectedClipId || activeClipId} selectedOverlayId={currentSelectedOverlayId} fps={fps} currentFrame={editorSecondsToFrame(projectTime, fps)} collapsed={timelineCollapsed} pixelsPerSecond={timelineZoom} onSelect={selectClip} onSelectOverlay={selectOverlay} onSeek={seekTimeline} onMove={moveTimelineClip} onTrim={trimTimelineClip} onMoveOverlay={moveOverlay} onMoveOverlayLayer={moveOverlayLayer} onAddClip={addClipToTimeline} onRemoveClip={(clipId) => { const clip = document.clips.find((item) => item.id === clipId); if (clip) removeClip(clip); }} onAddTrack={(kind) => kind === "audio" ? addAudioTrack() : addVideoTrack()} onSectionsChange={(sections) => setDocument((current) => ({ ...current, sections }))} />
  </main>;
}

