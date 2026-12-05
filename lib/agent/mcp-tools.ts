import "server-only";

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { clipStorage } from "@/lib/clipping/server";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createMcpProject, getMcpDraft, getMcpProject, getMcpSelection, listMcpProjects, updateMcpProjectName, writeMcpProject } from "@/lib/agent/mcp";
import { editorAssetKind, editorFrameToSeconds, editorSecondsToFrame, getEditorClipGreenScreen, getEditorDurationInFrames, normalizeEditorDocument, type EditorDocument, type EditorOverlay } from "@/lib/editor/document";
import { captionCues, createOverlay, ELEMENT_PRESETS, TEXT_PRESETS } from "@/lib/editor/presets";
import { getMcpMediaPreviewBytes, getMcpMedia, getMcpMediaForProjectAssets, listMcpMedia } from "@/lib/agent/media";
import { importPublicMedia } from "@/lib/agent/import-media";
import { importProjectFont } from "@/lib/agent/import-font";
import { studioDatabase } from "@/lib/supabase/admin";
import { renderEditorDocumentFrames } from "@/lib/hyperframes/editor-render";
import { validateHyperframesAnimation } from "@/lib/hyperframes/custom-animation";
import { MAX_CODE_BYTES, validateCode } from "@/lib/code-clips/validate";
import { findSoundEffect, SOUND_EFFECTS, type SoundEffect } from "@/lib/sfx";
import { EDITOR_BRIEFS, findEditorBrief } from "@/lib/agent/briefs";
import { EditorExportServiceError, getEditorExportStatus, queueEditorExport } from "@/lib/editor/export-service";

const projectId = z.string().uuid().optional().describe("Project UUID; defaults to the most recently updated project.");
const customParamSchema = z.array(z.object({
  key: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  label: z.string().trim().min(1).max(60),
  type: z.enum(["number", "color", "text", "select", "boolean", "font", "image"]),
  default: z.unknown(),
  min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().positive().finite().optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
})).max(40);
function validateCustomParams(schema: z.infer<typeof customParamSchema>, defaults: Record<string, unknown>, allowImageIds = false) {
  const keys = new Set<string>();
  for (const item of schema) {
    if (keys.has(item.key)) throw new Error(`Custom code parameter key "${item.key}" is duplicated.`);
    keys.add(item.key);
    if (item.min !== undefined && item.max !== undefined && item.min > item.max) throw new Error(`Parameter "${item.label}" has min greater than max.`);
    const value = defaults[item.key] ?? item.default;
    const valid = item.type === "number" ? typeof value === "number" && Number.isFinite(value) && (item.min === undefined || value >= item.min) && (item.max === undefined || value <= item.max)
      : item.type === "color" ? typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
      : item.type === "boolean" ? typeof value === "boolean"
      : item.type === "select" ? typeof value === "string" && Boolean(item.options?.includes(value))
      : item.type === "image" ? typeof value === "string" && (allowImageIds || value === "")
      : typeof value === "string";
    if (!valid) throw new Error(`Default value for custom code parameter "${item.label}" does not match its ${item.type} control.`);
  }
  for (const key of Object.keys(defaults)) if (!keys.has(key)) throw new Error(`Default value "${key}" has no matching parameter definition.`);
}
const response = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}) });
const userId = (ctx: ServerContext) => {
  const id = ctx.http?.authInfo?.extra?.userId;
  if (typeof id !== "string") throw new Error("The Studio key is invalid. Create a new key in the editor's Claude tab.");
  return id;
};
async function resolveClipTarget(user: string, projectId: string | undefined, requestedId: string) {
  if (requestedId !== "this") return requestedId;
  const project = await getMcpProject(user, projectId);
  const selection = await getMcpSelection(user);
  if (!selection?.selected_clip_id || selection.project_id !== project.id) throw new Error("No clip is selected in this project. Call get_selection or pass a clip ID from get_project.");
  return selection.selected_clip_id;
}
async function resolveOverlayTarget(user: string, projectId: string | undefined, requestedId: string) {
  if (requestedId !== "this") return requestedId;
  const project = await getMcpProject(user, projectId);
  const selection = await getMcpSelection(user);
  if (!selection?.selected_overlay_id || selection.project_id !== project.id) throw new Error("No text or element is selected in this project. Call get_selection or pass an overlay ID from get_project.");
  return selection.selected_overlay_id;
}
function findNextOpenFrame(doc: EditorDocument, trackId: string, durationInFrames: number, preferredStart: number) {
  let startFrame = preferredStart;
  const clips = doc.clips.filter((clip) => clip.trackId === trackId).sort((a, b) => a.startFrame - b.startFrame);
  for (const clip of clips) {
    if (startFrame + durationInFrames <= clip.startFrame) break;
    if (startFrame < clip.startFrame + clip.durationInFrames) startFrame = clip.startFrame + clip.durationInFrames;
  }
  return startFrame;
}
const safe = async (task: () => Promise<string>) => {
  try { return response(await task()); }
  catch (error) {
    const message = error instanceof Error ? error.message : "The editor operation failed.";
    console.error("Studio MCP tool error", error);
    if (error instanceof EditorExportServiceError) return response(error.message, true);
    return response(message.includes("Project") || message.includes("project") || message.includes("draft") || message.includes("clip") || message.includes("overlay") || message.includes("element") || message.includes("Custom code") || message.includes("changed") || message.includes("seconds") || message.includes("asset") || message.toLowerCase().includes("font") ? message : "Studio could not complete that edit. Check the project and try again.", true);
  }
};

async function storeBuiltinEffect(user: string, projectId: string, effect: SoundEffect) {
  const id = randomUUID();
  const extension = effect.file.toLowerCase().endsWith(".mp3") ? "mp3" : "wav";
  const contentType = extension === "mp3" ? "audio/mpeg" : "audio/wav";
  const name = `sfx-${effect.id}.${extension}`;
  const key = `editor/${user}/${projectId}/${id}/${name}`;
  const bytes = await readFile(join(process.cwd(), "public", "sfx", effect.file));
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) throw new Error("The selected built-in sound file is empty or exceeds 2 MB.");
  const { bucket, client } = clipStorage();
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, Metadata: { owner: user, project: projectId, media: id } }));
  try {
    const supabase = await studioDatabase();
    const now = new Date().toISOString();
    const { error } = await supabase.from("media").insert({ id, user_id: user, project_id: projectId, kind: "audio", name, storage_key: key, content_type: contentType, size_bytes: bytes.length, duration_sec: effect.length, transcript_status: "not_requested", contact_sheet_status: "not_requested", created_at: now, updated_at: now });
    if (error) throw error;
    return { id, key, name, size: bytes.length, duration: effect.length, contentType, createdAt: now };
  } catch (error) {
    await client.send(new (await import("@aws-sdk/client-s3")).DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
    throw error;
  }
}

export function registerStudioEditorTools(server: McpServer) {
  server.registerTool("get_guide", { title: "Studio editor guide", description: "Always call this first. Read the editing contract, workflow, tools, timing units, supported HyperFrames motion graphic, and review rules.", inputSchema: z.object({}) }, async () => response(
    `Studio editor guide (call this tool first):\n\nWorkflow: 1) get_guide. 2) list_projects/get_selection or create_project. 3) get_project/list_media and inspect video with get_media_detail. 4) Read an already saved transcript with get_media_transcript when available. 5) Use add_remotion_animation for a custom deterministic Canvas 2D animation; use add_hyperframes_animation for custom HTML/SVG + CSS + GSAP motion. For a simple title, add_motion_graphic is available. Use import_font to register a direct public HTTPS WOFF2/WOFF/TTF/OTF font file before applying its family with style_text; imported fonts are bundled into HyperFrames preview and export. 6) Read get_pending_draft; use render_frames at the entrance, hold, and exit to inspect the pending draft, then the user reviews and applies/discards in Studio. 7) Once the saved project is ready, call request_export; use get_export_status to follow the export and obtain its temporary download URL. Exports use the saved project snapshot, are limited to 70 seconds, and reserve 100 credits.\n\nAvailable style briefs: ${EDITOR_BRIEFS.map((brief) => `${brief.id} (${brief.name})`).join(", ")}. Call get_brief with a brief ID before building that style.\n\nSafety and persistence: timeline/document edit tools write an owner-scoped persistent draft only. They never update the saved project until the user applies it. Creating/renaming projects, saving reusable custom code and importing media are immediate owner-scoped operations. Drafts are revision checked.\n\nDocument: tracks have stable video/audio IDs; clips reference internal asset IDs and tracks; overlays represent text/captions/elements; sections are named ranges. Tool times are seconds; document times are integer frames at document.frame.fps. Use IDs returned by reads.\n\nEditing: add_clip uses existing internal media; move_clip, update_clip, duplicate_clip, split_clip, trim_clip, set_clip_style and delete_clip edit timeline clips. set_clip_style supports fit, transform, volume, color grading, and green-screen keying (key color, similarity, edge softness, spill suppression, an optional background asset or color, and background positioning). add_text/add_captions/add_element and update/style/delete text edit overlays. add_motion_graphic creates a reviewable kinetic title. For Remotion animation source, add_remotion_animation accepts one validated synchronous Canvas 2D drawing body, which receives timeline-local seconds and progress and is added as a Remotion lane in a reviewable draft. For bespoke HTML/SVG motion, use add_hyperframes_animation with scoped CSS and finite GSAP timeline calls; use update_hyperframes_animation to revise it. Animate visual children independently with staggered entrances, meaningful transitions, a readable hold, and a resolved exit within the requested duration. Keep text concise and inside the action-safe frame. Source stays in the pending draft until the user applies it. In the canvas, footage and audio use the master timeline clock; Remotion and HyperFrames animation lanes render as transparent layers and follow that playhead. Export renders the footage base and each assigned engine lane, then composites them in timeline order. For B-roll, inspect project media first; import a public direct media URL when needed, then add the imported media as a clip. Use get_code_clip_guide for ctx, t, u, w, h, p, M. Use validate_code before save_code_element, then list_code_elements/get_code_element and add_code_element to place a reusable custom element. Code draws synchronously with Canvas 2D; browser globals, imports, network/file access and unsafe prototype properties are refused, with instrumented loop/time limits. Saved custom code elements can define typed font and image parameters; image values are internal media IDs from that project, never public URLs. In code, use M.image(p.key) to get the preloaded image for ctx.drawImage. Section tools manage ranges. set_project_format supports 16:9, 9:16 and 1:1. 'this' resolves only to the selected item in the active project. Removing a clip does not delete S3 media.\n\nMedia: owner/project scoped media metadata is stored in Supabase and files in private S3. add_media_from_url accepts public HTTPS direct media, validates redirects/DNS, rejects private network targets and imports before any clip references it. Contact sheets are generated from the local uploaded video and stored in S3. MCP reads only transcripts that are already generated and saved on the media record; it does not start transcription. If none is saved, ask the user to import an SRT/VTT or provide timed text. Do not use ImageKit or change the clipping pipeline.\n\nAudio: list_sound_effects provides the bundled transition, interface, hit and recorded sample library. add_sound_effect imports/reuses the chosen effect in private S3/Supabase media and proposes timeline placement; upload_sound imports a user's own WAV/MP3. Both place timeline audio in a reviewable draft.\n\nStudio MCP keys authenticate only to the owner's Studio data and are separate from Anthropic credentials.`
  ));

  server.registerTool("import_font", { title: "Import a project font", description: "Import a direct public HTTPS WOFF2, WOFF, TTF, or OTF file into this project. Files must be 1 MB or smaller. The font is stored privately and added to the pending project draft for deterministic HyperFrames previews and exports.", inputSchema: z.object({ sourceUrl: z.string().url().max(2048), family: z.string().trim().min(1).max(60), weight: z.number().int().min(100).max(900).default(400), style: z.enum(["normal", "italic"]).default("normal"), projectId }) }, async ({ sourceUrl, family, weight, style, projectId: id }, ctx) => safe(async () => {
    const result = await importProjectFont({ userId: userId(ctx), projectId: id, sourceUrl, family, weight, style });
    return `Imported ${family} ${weight} ${style} (${result.font.fileName}) to ${result.project.title}. The font is in pending draft ${result.draftId}; use style_text with fontFamily "${family}" and review the draft in Studio before applying it.`;
  }));

  server.registerTool("get_brief", { title: "Read an editing style brief", description: "Read a reusable editing recipe with its cadence, composition, and review guidance. Call get_guide to list available brief IDs.", inputSchema: z.object({ briefId: z.string().trim().min(1).max(80) }), annotations: { readOnlyHint: true } }, async ({ briefId }, ctx) => safe(async () => {
    userId(ctx);
    const brief = findEditorBrief(briefId);
    if (!brief) throw new Error(`Editing brief "${briefId}" was not found. Call get_guide for the available briefs.`);
    return `${brief.name}\n${brief.summary}\n\n${brief.guidance}`;
  }));

  server.registerTool("get_code_clip_guide", { title: "Read the custom code element guide", description: "Explain the safe Canvas 2D drawing contract, allowed globals and M helpers for reusable custom code elements.", inputSchema: z.object({}), annotations: { readOnlyHint: true } }, async (_args, ctx) => safe(async () => {
    userId(ctx);
    return "Custom code element contract: write a synchronous JavaScript body that draws with ctx (CanvasRenderingContext2D), t (elapsed seconds), u (0â€“1 progress), w/h (canvas dimensions), p (read-only params), and M. Helpers: clamp, lerp, map, easing via M.ease(u) (default inOut), M.ease(u, 'outCubic'), or named methods such as M.ease.outCubic(u). Supported names include linear, in, out, inOut, inCubic, outCubic, inOutCubic, outQuint, outExpo, outBack, outBounce, outElastic, plus easeIn/easeOut/easeInOut and CSS ease-in/ease-out/ease-in-out aliases; unknown names fall back to inOut. Also spring, rand, noise2, roundRect, fitText, font, mix, alpha, path, image. For image parameters call M.image(p.key); it returns the selected project image or null. Use ctx.fillText/strokeText, paths, gradients and transforms. Use Math, Number, String, Array, Object, JSON and Path2D. External media cannot be loaded in code; import it to Studio first and use media tools. No DOM/window/document, imports, network/file APIs, timers, async code, eval, dynamic function creation, or prototype-sensitive property access. Loops and drawing are instrumented with per-frame instruction/time limits. Validate first with validate_code, save with save_code_element, then add_code_element to a reviewable draft. Parameters are JSON values and the saved element remains owner-scoped.";
  }));

  server.registerTool("create_project", { title: "Create an editor project", description: "Create a new empty Studio editor project. Project creation is immediate; subsequent timeline edits remain reviewable drafts.", inputSchema: z.object({ title: z.string().trim().min(1).max(120), format: z.enum(["16:9", "9:16", "1:1"]).default("16:9") }) }, async ({ title, format }, ctx) => safe(async () => {
    const project = await createMcpProject(userId(ctx), title, format);
    return `Created ${project.title} (${project.id}) in ${format}. Open it from My Projects; pass projectId ${project.id} to edit it with reviewable drafts.`;
  }));

  server.registerTool("update_project", { title: "Rename an editor project", description: "Update the name of a project you own. Timeline and format edits remain reviewable drafts.", inputSchema: z.object({ title: z.string().trim().min(1).max(120), projectId }) }, async ({ title, projectId: id }, ctx) => safe(async () => {
    const project = await updateMcpProjectName(userId(ctx), id, title);
    return `Renamed project ${project.id} to "${project.title}".`;
  }));

  server.registerTool("list_projects", { title: "List Studio projects", description: "List the signed-in user's editor projects. Use a returned project UUID for project-specific tools.", inputSchema: z.object({}) }, async (_args, ctx) => safe(async () => {
    const projects = await listMcpProjects(userId(ctx));
    return projects.length ? projects.map((project) => `- ${project.title} (id: ${project.id}, updated: ${project.updated_at})`).join("\n") : "No editor projects found.";
  }));

  server.registerTool("get_selection", { title: "Get editor selection", description: "Returns the project and clip/text overlay currently selected in the open Studio editor. This is what 'this' refers to.", inputSchema: z.object({}) }, async (_args, ctx) => safe(async () => {
    const user = userId(ctx);
    const selection = await getMcpSelection(user);
    if (!selection?.project_id) return "No editor project is currently open. Use list_projects to choose one.";
    const project = await getMcpProject(user, selection.project_id);
    return `Open project: ${project.title} (${project.id}). Selected clip: ${selection.selected_clip_id ?? "none"}. Selected text/element: ${selection.selected_overlay_id ?? "none"}.`;
  }));

  server.registerTool("get_project", { title: "Read a Studio project", description: "Read project metadata, media, tracks, clips, text overlays, captions, and sections. Times in tools are seconds; document data is also returned in frames.", inputSchema: z.object({ projectId }) }, async ({ projectId: id }, ctx) => safe(async () => {
    const project = await getMcpProject(userId(ctx), id);
    return JSON.stringify({ id: project.id, title: project.title, updatedAt: project.updated_at, ...project.document }, null, 2);
  }));

  server.registerTool("render_frames", { title: "Inspect editor preview frames", description: "Render selected still frames of the saved or pending-review editor timeline. Footage is rendered once; HyperFrames and Remotion overlay lanes are rendered with their assigned engine and composited in timeline order. Use selected times or sample a short range after edits. Each request renders at most four frames.", inputSchema: z.object({ times: z.array(z.number().min(0).max(7200)).min(1).max(4).optional(), fromSeconds: z.number().min(0).max(7200).optional(), toSeconds: z.number().min(0).max(7200).optional(), clipId: z.string().min(1).optional(), count: z.number().int().min(1).max(4).default(4), projectId }) , annotations: { readOnlyHint: true } }, async ({ times, fromSeconds, toSeconds, clipId, count, projectId: id }, ctx) => {
    try {
      const user = userId(ctx);
      const project = await getMcpProject(user, id);
      const pending = await getMcpDraft(user, project.id);
      const doc = pending ? normalizeEditorDocument(pending.proposed_document) : project.document;
      if (!doc.clips.some((clip) => doc.assets.some((asset) => asset.id === clip.assetId && !asset.contentType.startsWith("audio/"))) && !doc.overlays.length) return response("Nothing visual is on the project timeline yet. Add media or text before rendering frames.", true);
      if (toSeconds !== undefined && fromSeconds !== undefined && toSeconds < fromSeconds) return response("toSeconds must be greater than or equal to fromSeconds.", true);
      const duration = getEditorDurationInFrames(doc);
      let rangeStart = fromSeconds ?? 0;
      let rangeEnd = toSeconds ?? editorFrameToSeconds(duration - 1, doc.frame.fps);
      if (clipId) {
        const target = clipId === "this" ? (await getMcpSelection(user))?.selected_clip_id : clipId;
        const clip = doc.clips.find((item) => item.id === target);
        if (!clip) return response("Clip not found in this project's current document or pending draft.", true);
        rangeStart = editorFrameToSeconds(clip.startFrame, doc.frame.fps);
        rangeEnd = editorFrameToSeconds(Math.max(clip.startFrame, clip.startFrame + clip.durationInFrames - 1), doc.frame.fps);
      }
      let requested = times?.map((seconds) => editorSecondsToFrame(seconds, doc.frame.fps));
      if (!requested) {
        const start = Math.min(duration - 1, editorSecondsToFrame(rangeStart, doc.frame.fps));
        const end = Math.min(duration - 1, editorSecondsToFrame(rangeEnd, doc.frame.fps));
        requested = count === 1 ? [start] : Array.from({ length: count }, (_, index) => Math.round(start + ((Math.max(start, end) - start) * (index + 0.5)) / count));
      }
      requested = [...new Set(requested.map((frame) => Math.max(0, Math.min(duration - 1, frame))))].slice(0, 4);
      const media = await getMcpMediaForProjectAssets(user, project.id, doc.assets.map((asset) => asset.id));
      const available = new Map(media.map((item) => [item.id, item.storageKey]));
      const frameMedia = doc.assets.flatMap((asset) => {
        const storageKey = available.get(asset.id);
        return storageKey ? [{ id: asset.id, storageKey }] : [];
      });
      const missing = doc.clips.filter((clip) => !doc.assets.some((asset) => asset.id === clip.assetId && asset.contentType.startsWith("audio/")) && !available.has(clip.assetId));
      if (missing.length) return response("Some timeline media has no owner-scoped Supabase media row or signed S3 URL. Re-import/re-upload those assets before frame inspection.", true);
      const rendered = await renderEditorDocumentFrames({ userId: user, projectId: project.id, document: doc, media: frameMedia, frames: requested });
      const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
        { type: "text", text: `Rendered ${rendered.length} editor review frames for ${project.title} using the assigned animation engines (${doc.format}, ${doc.frame.width}×${doc.frame.height}, ${doc.frame.fps} fps).` },
      ];
      for (const item of rendered) {
        const seconds = editorFrameToSeconds(item.frame, doc.frame.fps);
        const label = `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")} (frame ${item.frame})`;
        content.push({ type: "text", text: label }, { type: "image", data: item.jpeg, mimeType: "image/jpeg" });
      }
      return { content };
    } catch (error) {
      console.error("Studio MCP frame rendering failed", error);
      return response(error instanceof Error ? error.message : "Studio could not render the editor frames. Check the HyperFrames worker, FFmpeg, and Remotion Lambda configuration.", true);
    }
  });

  server.registerTool("get_pending_draft", { title: "Read pending editor draft", description: "Read the current proposed changes for review. Draft edits are not applied until the user approves in Studio.", inputSchema: z.object({ projectId }) }, async ({ projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    const draft = await getMcpDraft(user, project.id);
    return draft ? JSON.stringify({ id: draft.id, projectId: project.id, projectTitle: project.title, baseUpdatedAt: draft.base_updated_at, updatedAt: draft.updated_at, summary: draft.change_summary, document: draft.proposed_document, status: draft.status }, null, 2) : "There is no pending draft for this project.";
  }));

  server.registerTool("get_media_detail", { title: "Inspect project media", description: "Read metadata and, when available, a thumbnail for one existing asset before proposing timeline edits. Does not expose arbitrary storage paths.", inputSchema: z.object({ assetId: z.string().min(1), projectId }) }, async ({ assetId, projectId: id }, ctx) => {
    try {
      const item = await getMcpMedia(userId(ctx), id, assetId);
      const details = JSON.stringify({ id: item.id, name: item.name, kind: item.kind, contentType: item.contentType, sizeBytes: item.sizeBytes, durationSeconds: item.durationSec, width: item.width, height: item.height, previewUrl: item.url, thumbnailUrl: item.thumbnailUrl, contactSheetAvailable: Boolean(item.contactSheetUrl), contactSheetStatus: item.contactSheetStatus, transcriptStatus: item.transcriptStatus, transcriptWordCount: item.transcript?.length ?? 0 }, null, 2);
      const sheet = await getMcpMediaPreviewBytes(userId(ctx), id, assetId);
      return { content: [{ type: "text" as const, text: details }, ...(sheet ? [{ type: "image" as const, data: sheet.data, mimeType: sheet.mimeType }] : [])] };
    } catch (error) {
      console.error("Studio MCP media inspection error", error);
      return response(error instanceof Error && error.message.startsWith("Media asset") ? error.message : "Studio could not inspect that media asset. Check the project and asset ID.", true);
    }
  });

  server.registerTool("get_media", { title: "Inspect a media file", description: "Read one project's media metadata and return its stored contact sheet, or render a HyperFrames poster frame for a video without one. Use this before proposing edits to a source video.", inputSchema: z.object({ mediaId: z.string().uuid(), projectId }) }, async ({ mediaId, projectId: id }, ctx) => {
    try {
      const user = userId(ctx);
      const item = await getMcpMedia(user, id, mediaId);
      let preview = await getMcpMediaPreviewBytes(user, id, mediaId);
      let previewSource: "contact-sheet" | "poster-frame" | "none" = preview ? "contact-sheet" : "none";
      if (!preview && item.kind === "video") {
        try {
          const project = await getMcpProject(user, id);
          const fps = project.document.frame.fps;
          const track = { id: "agent-media-preview-video", name: "Video 1", kind: "video" as const };
          const asset = {
            id: item.id, name: item.name, key: item.storageKey, contentType: item.contentType, size: item.sizeBytes,
            durationInFrames: Math.max(1, editorSecondsToFrame(item.durationSec ?? 1, fps)), width: item.width ?? undefined,
            height: item.height ?? undefined, createdAt: item.createdAt,
          };
          const previewDoc = normalizeEditorDocument({
            version: 1, format: project.document.format, frame: project.document.frame, tracks: [track], assets: [asset],
            clips: [{ id: randomUUID(), assetId: item.id, trackId: track.id, startFrame: 0, trimStartFrame: 0, durationInFrames: 1 }],
            overlays: [], sections: [],
          });
          const [frame] = await renderEditorDocumentFrames({ userId: user, projectId: item.projectId, document: previewDoc, media: [{ id: item.id, storageKey: item.storageKey }], frames: [0] });
          if (frame) {
            preview = { data: frame.jpeg, mimeType: "image/jpeg" };
            previewSource = "poster-frame";
          }
        } catch (error) {
          console.warn("Studio MCP could not render a fallback media poster:", error instanceof Error ? error.message : "unknown error");
        }
      }
      return { content: [{ type: "text" as const, text: JSON.stringify({ id: item.id, name: item.name, kind: item.kind, contentType: item.contentType, sizeBytes: item.sizeBytes, durationSeconds: item.durationSec, width: item.width, height: item.height, contactSheetStatus: item.contactSheetStatus, transcriptStatus: item.transcriptStatus, transcriptWordCount: item.transcript?.length ?? 0, previewSource }, null, 2) }, ...(preview ? [{ type: "image" as const, data: preview.data, mimeType: preview.mimeType }] : [])] };
    } catch (error) { console.error("Studio MCP media inspection error", error); return response("Studio could not inspect that media. Check the project and media ID.", true); }
  });

  server.registerTool("get_media_transcript", { title: "Read media transcript", description: "Return the stored Whisper word-level transcript and timestamps for one video or audio asset.", inputSchema: z.object({ mediaId: z.string().uuid(), projectId }) }, async ({ mediaId, projectId: id }, ctx) => safe(async () => {
    const media = await getMcpMedia(userId(ctx), id, mediaId);
    if (media.transcriptStatus === "queued" || media.transcriptStatus === "processing") return `The transcript for this media is ${media.transcriptStatus}. Wait for upload transcription to finish, then call get_media_transcript again. MCP only reads saved transcripts.`;
    if (media.transcriptStatus !== "ready" || !media.transcript) return `No saved transcript is available for this media (status: ${media.transcriptStatus}). MCP only reads transcripts; import an SRT/VTT or save timed text in Studio, then try again.`;
    return JSON.stringify({ mediaId, durationSeconds: media.durationSec, words: media.transcript }, null, 2);
  }));


  server.registerTool("add_captions", { title: "Add transcript-timed captions", description: "Create animated, word-timed captions from a media item's stored Whisper transcript. Captions follow the timeline clip's trim and placement. Choose one of the built-in caption looks; edits remain a reviewable draft.", inputSchema: z.object({ mediaId: z.string().uuid(), clipId: z.string().uuid().optional(), wordsPerCaption: z.number().int().min(1).max(4).default(4), pauseSeconds: z.number().min(0.05).max(2).default(0.45), look: z.enum(["crisp", "lead-in", "accent", "heavy-fill", "kinetic"]).optional(), fromSeconds: z.number().min(0).optional(), toSeconds: z.number().positive().optional(), projectId }) }, async ({ mediaId, clipId, wordsPerCaption, pauseSeconds, look, fromSeconds, toSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    const media = await getMcpMedia(user, id, mediaId);
    if (!media.transcript || media.transcriptStatus !== "ready") {
      if (media.transcriptStatus === "queued" || media.transcriptStatus === "processing") throw new Error(`The transcript is ${media.transcriptStatus}; wait for upload transcription to finish before adding captions.`);
      throw new Error(`No saved transcript is available (status: ${media.transcriptStatus}). MCP does not start transcription; import an SRT/VTT or save timed text in Studio first.`);
    }
    const project = await getMcpProject(user, id);
    const lookById = { crisp: "crisp-caption", "lead-in": "lead-in-caption", accent: "accent-caption", "heavy-fill": "heavy-caption", kinetic: "kinetic-caption" } as const;
    let added = 0;
    let sourceClipId = "";
    let selectedLook: keyof typeof lookById = "kinetic";
    const result = await writeMcpProject(user, project.id, (workingDoc) => {
      // Resolve the source from the pending draft too; it may contain a clip added moments ago.
      const sourceClip = clipId
        ? workingDoc.clips.find((clip) => clip.id === clipId && clip.assetId === mediaId)
        : workingDoc.clips.find((clip) => clip.assetId === mediaId);
      if (!sourceClip) throw new Error(`No timeline clip uses ${media.name}. Add it to the timeline first or pass a clipId from get_project.`);
      sourceClipId = sourceClip.id;
      const trimStart = sourceClip.trimStartFrame / workingDoc.frame.fps;
      const playableEnd = trimStart + sourceClip.durationInFrames / workingDoc.frame.fps;
      const rangeStart = Math.max(trimStart, fromSeconds ?? trimStart);
      const rangeEnd = Math.min(playableEnd, toSeconds ?? playableEnd);
      if (rangeEnd <= rangeStart) throw new Error("The requested transcript range is outside the selected clip.");
      const timedWords = media.transcript!.filter((word) => word.end > rangeStart && word.start < rangeEnd);
      if (!timedWords.length) throw new Error("No transcript words were found in that time range.");
      selectedLook = look ?? (workingDoc.format === "9:16" ? "crisp" : "kinetic");
      const preset = ELEMENT_PRESETS.find((entry) => entry.elementId === lookById[selectedLook]);
      if (!preset) throw new Error(`The ${selectedLook} caption preset is unavailable.`);
      const overlays: EditorOverlay[] = [];
      let cursor = 0;
      while (cursor < timedWords.length) {
        const group = [timedWords[cursor]!];
        cursor++;
        while (cursor < timedWords.length && group.length < wordsPerCaption) {
          const previous = group[group.length - 1]!;
          const next = timedWords[cursor]!;
          if (next.start - previous.end >= pauseSeconds || /[.!?]$/.test(previous.word.trim())) break;
          group.push(next);
          cursor++;
        }
        if (!group.length) continue;
        const first = group[0]!;
        const last = group[group.length - 1]!;
        const sourceStart = Math.max(first.start, rangeStart);
        const sourceEnd = Math.min(last.end, rangeEnd);
        if (sourceEnd <= sourceStart) continue;
        const startFrame = sourceClip.startFrame + Math.round((sourceStart - trimStart) * workingDoc.frame.fps);
        const durationInFrames = Math.max(1, Math.round((sourceEnd - sourceStart) * workingDoc.frame.fps));
        const words = group.map((word) => word.word.trim()).filter(Boolean);
        if (!words.length) continue;
        const emphasisIndex = Math.max(0, words.reduce((best, word, index) => word.length > words[best]!.length ? index : best, 0));
        const text = words.map((word, index) => index === emphasisIndex ? `*${word}*` : word).join(" ");
        const overlay = createOverlay(preset, "caption", startFrame, workingDoc.frame.fps);
        overlay.text = text;
        overlay.durationInFrames = durationInFrames;
        overlay.captions = group.map((word, index) => {
          const relativeStartMs = Math.max(0, Math.round((word.start - sourceStart) * 1000));
          const relativeEndMs = Math.max(relativeStartMs + 1, Math.round((Math.min(word.end, sourceEnd) - sourceStart) * 1000));
          return { text: `${index ? " " : ""}${word.word.trim()}`, startMs: relativeStartMs, endMs: relativeEndMs, timestampMs: Math.round((relativeStartMs + relativeEndMs) / 2), confidence: null };
        });
        overlays.push(overlay);
      }
      if (!overlays.length) throw new Error("No caption phrases could be created from those transcript words.");
      added = overlays.length;
      return { ...workingDoc, overlays: [...workingDoc.overlays, ...overlays] };
    });
    return `Created ${added} ${selectedLook} transcript-timed caption phrases from ${media.name} in ${result.project.title}, aligned to clip ${sourceClipId}. Review and apply draft ${result.draftId}.`;
  }));

  server.registerTool("list_elements", { title: "List editor presets", description: "List built-in title, caption, lower-third, background, transition, and callout presets available in this editor.", inputSchema: z.object({ category: z.string().trim().max(40).optional(), query: z.string().trim().max(80).optional() }) }, async ({ category, query }, ctx) => safe(async () => {
    const user = userId(ctx);
    const search = query?.toLowerCase();
    const presets = [...TEXT_PRESETS.map((preset) => ({ ...preset, kind: "text", category: "Titles" })), ...ELEMENT_PRESETS];
    const filtered = presets.filter((preset) => (!category || preset.category.toLowerCase() === category.toLowerCase()) && (!search || `${preset.name} ${preset.category} ${"subtitle" in preset ? preset.subtitle : ""} ${preset.elementId}`.toLowerCase().includes(search)));
    const supabase = await studioDatabase();
    const { data: custom, error } = await supabase.from("editor_code_elements").select("id,name,category,param_schema,default_duration_seconds,layout,fonts,updated_at").eq("user_id", user).order("updated_at", { ascending: false }).limit(100);
    if (error) throw error;
    const customElements = (custom ?? []).filter((element) => (!category || category.toLowerCase() === "mine" || element.category.toLowerCase() === category.toLowerCase()) && (!search || `${element.name} ${element.category} ${element.id}`.toLowerCase().includes(search)));
    const entries = [
      ...filtered.map((preset) => `- ${preset.elementId} â€” ${preset.name} (${preset.category}; ${preset.kind}; ${preset.seconds.toFixed(1)}s)`),
      ...customElements.map((element) => `- ${element.id} â€” ${element.name} (${element.category}; custom code; ${element.layout}; ${element.default_duration_seconds}s; params: ${(element.param_schema as Array<{ label?: string }>).map((param) => param.label).filter(Boolean).join(", ") || "none"}; fonts: ${(element.fonts ?? []).join(", ") || "none"})`),
    ];
    return entries.length ? entries.join("\n") : "No elements match. Omit category or query to list all available elements.";
  }));

  server.registerTool("get_element", { title: "Inspect an editor preset", description: "Read the styling defaults for one built-in title, caption, lower third, background, transition, or callout before adding it.", inputSchema: z.object({ elementId: z.string().trim().min(1).max(80) }) }, async ({ elementId }, ctx) => safe(async () => {
    const user = userId(ctx);
    const preset = [...TEXT_PRESETS, ...ELEMENT_PRESETS].find((item) => item.elementId === elementId);
    if (preset) return JSON.stringify({ ...preset, kind: "kind" in preset ? preset.kind : "text", timing: { durationSeconds: preset.seconds, requiresTranscript: false } }, null, 2);
    const supabase = await studioDatabase();
    const { data, error } = await supabase.from("editor_code_elements").select("id,name,category,code,param_schema,default_params,default_duration_seconds,fonts,layout,updated_at").eq("id", elementId).eq("user_id", user).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Element not found. Call list_elements and use one of its IDs.");
    const issue = validateCode(data.code);
    if (issue) throw new Error(`Saved code is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    return JSON.stringify({ ...data, elementId: data.id, kind: "custom-code", paramSchema: data.param_schema, defaultParams: data.default_params, durationSeconds: data.default_duration_seconds }, null, 2);
  }));

  server.registerTool("validate_code", { title: "Validate a custom code element", description: "Check a synchronous Canvas 2D code body against Studio's AST allowlist and loop/runtime limits. It does not execute or save the code.", inputSchema: z.object({ code: z.string().max(MAX_CODE_BYTES) }), annotations: { readOnlyHint: true } }, async ({ code }, ctx) => safe(async () => {
    userId(ctx);
    const issue = validateCode(code);
    return issue ? `Invalid custom code at line ${issue.line}, column ${issue.column}: ${issue.message}` : "Code is valid. Only the supplied Canvas context, timing values, parameters, and safe M helpers are available.";
  }));

  server.registerTool("list_code_elements", { title: "List saved custom code elements", description: "List the signed-in user's reusable custom Canvas code elements and parameter controls.", inputSchema: z.object({}) }, async (_args, ctx) => safe(async () => {
    const user = userId(ctx); const supabase = await studioDatabase();
    const { data, error } = await supabase.from("editor_code_elements").select("id,name,category,param_schema,default_duration_seconds,layout,fonts,updated_at").eq("user_id", user).order("updated_at", { ascending: false }).limit(100);
    if (error) throw error;
    return data?.length ? data.map((item) => `- ${item.name} (elementId: ${item.id}, ${item.category}, ${item.layout}, ${item.default_duration_seconds}s; controls: ${(item.param_schema as Array<{ label?: string }>).map((param) => param.label).join(", ") || "none"}; fonts: ${(item.fonts ?? []).join(", ") || "none"})`).join("\n") : "No custom code elements saved yet. Use save_code_element to add one.";
  }));

  server.registerTool("get_code_element", { title: "Read a custom code element", description: "Read the source, category, parameters, and default duration for a reusable custom code element you own.", inputSchema: z.object({ elementId: z.string().uuid() }) }, async ({ elementId }, ctx) => safe(async () => {
    const user = userId(ctx); const supabase = await studioDatabase();
    const { data, error } = await supabase.from("editor_code_elements").select("id,name,category,code,param_schema,default_params,default_duration_seconds,fonts,layout,created_at,updated_at").eq("id", elementId).eq("user_id", user).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Custom code element not found. Call list_code_elements for available IDs.");
    const issue = validateCode(data.code);
    if (issue) throw new Error(`Saved code is no longer valid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    return JSON.stringify(data, null, 2);
  }));

  const saveCustomElementSchema = z.object({ name: z.string().trim().min(1).max(80), category: z.enum(["titles", "lower-thirds", "logos", "backgrounds", "transitions", "callouts"]).default("callouts"), code: z.string().min(1).max(MAX_CODE_BYTES), paramSchema: customParamSchema.default([]), defaultParams: z.record(z.string(), z.unknown()).default({}), fonts: z.array(z.string().trim().min(1).max(100)).max(10).default([]), layout: z.enum(["full", "title", "caption", "lower-third", "square", "callout"]).default("callout"), seconds: z.number().positive().max(600).default(4), durationSeconds: z.number().positive().max(600).optional() });
  const saveCustomElement = async ({ name, category, code, paramSchema, defaultParams, fonts, layout, seconds, durationSeconds }: z.infer<typeof saveCustomElementSchema>, ctx: ServerContext) => safe(async () => {
    const issue = validateCode(code);
    if (issue) throw new Error(`Custom code is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    validateCustomParams(paramSchema, defaultParams);
    const user = userId(ctx); const supabase = await studioDatabase();
    const jsonSchema = JSON.parse(JSON.stringify(paramSchema)) as import("@/lib/supabase/database.types").Json;
    const jsonParams = JSON.parse(JSON.stringify(defaultParams)) as import("@/lib/supabase/database.types").Json;
    const finalDuration = durationSeconds ?? seconds;
    const { data, error } = await supabase.from("editor_code_elements").insert({ user_id: user, name, category, code, param_schema: jsonSchema, default_params: jsonParams, default_duration_seconds: finalDuration, fonts, layout }).select("id,name").single();
    if (error) throw error;
    return `Saved reusable custom code element ${data.name} (${data.id}). Use add_code_element with this ID to place it on a project timeline.`;
  });
  server.registerTool("save_code_element", { title: "Save a reusable custom code element", description: "Validate and save an owner-scoped custom Canvas element and its editable inspector controls. Parameter keys are exposed to code as p[key].", inputSchema: saveCustomElementSchema }, saveCustomElement);
  server.registerTool("save_element", { title: "Save a reusable custom code element", description: "Compatibility alias matching the editor reference: validate and save an owner-scoped custom Canvas code element. Use list_elements/get_element to find it, then add_code_element to place it.", inputSchema: saveCustomElementSchema }, saveCustomElement);

  server.registerTool("add_code_element", { title: "Add a saved custom code element", description: "Place one of your saved, validated custom code elements on a project timeline as a reviewable draft.", inputSchema: z.object({ elementId: z.string().uuid(), startSeconds: z.number().min(0).max(7200).default(0), durationSeconds: z.number().positive().max(600).optional(), params: z.record(z.string(), z.unknown()).optional(), projectId }) }, async ({ elementId, startSeconds, durationSeconds, params, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const supabase = await studioDatabase();
    const { data: element, error } = await supabase.from("editor_code_elements").select("id,name,code,param_schema,default_params,default_duration_seconds,category,fonts,layout").eq("id", elementId).eq("user_id", user).maybeSingle();
    if (error) throw error;
    if (!element) throw new Error("Custom code element not found. Call list_code_elements and use an ID you own.");
    const issue = validateCode(element.code);
    if (issue) throw new Error(`Saved code is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    let overlayId = "";
    const result = await writeMcpProject(user, id, (doc) => {
      overlayId = randomUUID();
      const savedSchema = element.param_schema as unknown as NonNullable<EditorOverlay["paramsSchema"]>;
      const mergedParams = { ...(element.default_params as Record<string, unknown>), ...(params ?? {}) };
      validateCustomParams(savedSchema, mergedParams, true);
      for (const parameter of savedSchema.filter((item) => item.type === "image")) {
        const mediaId = mergedParams[parameter.key];
        if (typeof mediaId !== "string" || !mediaId) continue;
        const media = doc.assets.find((asset) => asset.id === mediaId && asset.contentType.startsWith("image/"));
        if (!media) throw new Error(`Image parameter "${parameter.label}" must reference an image already in this project's media library.`);
      }
      const layout = element.layout as NonNullable<EditorOverlay["layout"]>;
      const overlay: EditorOverlay = {
        id: overlayId, elementId: `custom:${element.id}`, kind: "element", category: element.category, name: element.name, text: "", subtitle: "", startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), durationInFrames: Math.max(1, editorSecondsToFrame(durationSeconds ?? Number(element.default_duration_seconds), doc.frame.fps)), fontFamily: "Inter", fontSize: 48, fontWeight: 600, color: "#ffffff", accentColor: "#ff5a1f", backgroundColor: "transparent", align: "center", placement: layout === "lower-third" ? "lower-third" : layout === "caption" ? "top-left" : "center", position: layout === "full" ? undefined : layout === "caption" ? { x: 50, y: 25 } : layout === "title" ? { x: 50, y: 34 } : layout === "lower-third" ? { x: 50, y: 80 } : { x: 50, y: 50 }, captions: [], code: element.code, params: mergedParams, paramsSchema: savedSchema, fonts: element.fonts, layout,
      };
      return { ...doc, overlays: [...doc.overlays, overlay] };
    });
    return `Added ${element.name} (${overlayId}) to ${result.project.title} as pending review draft ${result.draftId}.`;
  }));

  server.registerTool("add_element", { title: "Add a styled editor element", description: "Add a built-in title, caption, lower third, background, transition, or callout preset to the project as a reviewable draft. Use list_elements first. Times are seconds.", inputSchema: z.object({ elementId: z.string().trim().min(1).max(80), startSeconds: z.number().min(0).max(3600).default(0), durationSeconds: z.number().positive().max(600).optional(), text: z.string().max(1000).optional(), projectId }) }, async ({ elementId, startSeconds, durationSeconds, text: overrideText, projectId: id }, ctx) => safe(async () => {
    const preset = [...TEXT_PRESETS, ...ELEMENT_PRESETS].find((item) => item.elementId === elementId);
    if (!preset) throw new Error("Preset not found. Call list_elements and use one of its element IDs.");
    let overlayId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      const kind = ("kind" in preset ? preset.kind : "text") as EditorOverlay["kind"];
      const durationInFrames = Math.max(1, editorSecondsToFrame(durationSeconds ?? preset.seconds, doc.frame.fps));
      const overlay = createOverlay(preset, kind, editorSecondsToFrame(startSeconds, doc.frame.fps), doc.frame.fps);
      overlayId = overlay.id;
      const text = overrideText ?? preset.text;
      return { ...doc, overlays: [...doc.overlays, { ...overlay, text, durationInFrames, captions: kind === "caption" ? captionCues(text, durationInFrames, doc.frame.fps) : [] }] };
    });
    return `Added ${preset.name} (${overlayId}) to ${result.project.title} at ${startSeconds}s as pending draft ${result.draftId}. Review and apply it in Studio.`;
  }));

  server.registerTool("list_media", { title: "List project media", description: "List the existing video, image and audio assets available to add to the selected project timeline.", inputSchema: z.object({ projectId }) }, async ({ projectId: id }, ctx) => safe(async () => {
    const { media } = await listMcpMedia(userId(ctx), id);
    return media.length ? media.map((asset) => `- ${asset.name} (mediaId: ${asset.id}; ${asset.kind}; ${asset.contentType}; ${asset.sizeBytes} bytes; ${asset.durationSec ?? "duration unknown"}s; transcript ${asset.transcriptStatus}; contact sheet ${asset.contactSheetStatus})`).join("\n") : "No media assets are attached to this project yet.";
  }));

  server.registerTool("add_media_from_url", { title: "Import media to Studio", description: "Import a direct public HTTPS video, audio, or raster image file into the owner's private S3 library. Private network destinations, redirects to private hosts, SVG, HTML, and oversized files are rejected. Timeline clips use the returned internal media ID, never the external URL.", inputSchema: z.object({ url: z.url(), name: z.string().trim().min(1).max(200).optional(), durationSeconds: z.number().positive().max(7200).optional(), projectId }) }, async ({ url, name, durationSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    const imported = await importPublicMedia({ userId: user, projectId: project.id, sourceUrl: url, requestedName: name });
    if (durationSeconds) {
      const supabase = await studioDatabase();
      const { error } = await supabase.from("media").update({ duration_sec: durationSeconds, updated_at: new Date().toISOString() }).eq("id", imported.asset.id).eq("user_id", user).eq("project_id", project.id);
      if (error) throw error;
    }
    const durationInFrames = durationSeconds ? Math.max(1, editorSecondsToFrame(durationSeconds, project.document.frame.fps)) : imported.kind === "image" ? project.document.frame.fps * 5 : 0;
    const asset = { ...imported.asset, durationInFrames };
    const result = await writeMcpProject(user, project.id, (doc) => ({ ...doc, assets: doc.assets.some((item) => item.id === asset.id) ? doc.assets : [...doc.assets, asset] }));
    return `Imported ${asset.name} (${imported.kind}, ${(asset.size / 1024 / 1024).toFixed(1)} MB) into private S3 media. Internal media ID: ${asset.id}. It is available in pending draft ${result.draftId}; use add_clip with this ID after review. ${imported.kind === "image" ? "Image clips default to 5 seconds." : durationSeconds ? `Duration set to ${durationSeconds}s.` : "Duration is unknown; provide durationSeconds when placing it on the timeline."}`;
  }));

  server.registerTool("upload_sound", { title: "Upload a custom sound effect", description: "Store a short WAV or MP3 sound (base64, maximum 2 MB) in the project's private S3 media library. Optionally add it to a reviewable timeline draft at a chosen time.", inputSchema: z.object({ name: z.string().trim().min(1).max(100), data: z.string().min(16).max(2_800_000), startSeconds: z.number().min(0).optional(), durationSeconds: z.number().positive().max(60).optional(), volume: z.number().min(0).max(2).default(0.3), projectId }) }, async ({ name, data, startSeconds, durationSeconds, volume, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw new Error("Sound data must be valid base64.");
    const bytes = Buffer.from(data, "base64");
    if (bytes.length < 12 || bytes.length > 2 * 1024 * 1024) throw new Error("Sound file must be between 12 bytes and 2 MB.");
    const wav = bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WAVE";
    const mp3 = bytes.subarray(0, 3).toString("ascii") === "ID3" || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
    if (!wav && !mp3) throw new Error("Only WAV and MP3 sound files are supported.");
    const mediaId = randomUUID();
    const ext = wav ? "wav" : "mp3";
    const contentType = wav ? "audio/wav" : "audio/mpeg";
    const cleanName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").slice(0, 90);
    const filename = `${cleanName}.${ext}`;
    const key = `editor/${user}/${project.id}/${mediaId}/${filename}`;
    const { bucket, client } = clipStorage();
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, Metadata: { owner: user, project: project.id, media: mediaId } }));
    const now = new Date().toISOString();
    const supabase = await studioDatabase();
    const { error } = await supabase.from("media").insert({ id: mediaId, user_id: user, project_id: project.id, kind: "audio", name: filename, storage_key: key, content_type: contentType, size_bytes: bytes.length, duration_sec: durationSeconds ?? null, transcript_status: "not_requested", contact_sheet_status: "not_requested", created_at: now, updated_at: now });
    if (error) { await client.send(new (await import("@aws-sdk/client-s3")).DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined); throw error; }
    const asset = { id: mediaId, name: filename, key, contentType, size: bytes.length, durationInFrames: durationSeconds ? editorSecondsToFrame(durationSeconds, project.document.frame.fps) : 0, createdAt: now };
    const result = await writeMcpProject(user, project.id, (doc) => {
      const audioTracks = doc.tracks.filter((track) => track.kind === "audio");
      const track = audioTracks.at(-1) ?? { id: randomUUID(), name: "Audio 1", kind: "audio" as const };
      const durationInFrames = Math.max(1, asset.durationInFrames || Math.round(2 * doc.frame.fps));
      const clip = startSeconds === undefined ? null : { id: randomUUID(), assetId: mediaId, trackId: track.id, startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), trimStartFrame: 0, durationInFrames, volume: Math.min(1, volume) };
      return { ...doc, assets: [...doc.assets, asset], tracks: doc.tracks.some((item) => item.id === track.id) ? doc.tracks : [...doc.tracks, track], clips: clip ? [...doc.clips, clip] : doc.clips };
    });
    return `Uploaded ${filename} to private S3 media (ID ${mediaId}). ${startSeconds === undefined ? "It is available in the media library." : `Added to the audio timeline at ${startSeconds}s with volume ${Math.min(1, volume)}.`} Review draft ${result.draftId} in Studio.`;
  }));

  server.registerTool("list_sound_effects", { title: "List built-in sound effects", description: "List the bundled transition, interface, hit and recorded sound effects available to add to this project's media and timeline.", inputSchema: z.object({}), annotations: { readOnlyHint: true } }, async (_args, ctx) => safe(async () => {
    userId(ctx);
    return [...new Set(SOUND_EFFECTS.map((effect) => effect.group))].map((group) => `## ${group}\n${SOUND_EFFECTS.filter((effect) => effect.group === group).map((effect) => `- ${effect.id}: ${effect.name} (${effect.length.toFixed(2)}s)`).join("\n")}`).join("\n\n");
  }));

  server.registerTool("add_sound_effect", { title: "Add a built-in sound effect", description: "Add a built-in sound effect from the bundled reference library to project media and a reviewable audio timeline draft. Reuses an existing project media copy; supports trimming and automatic separate tracks for overlapping sounds.", inputSchema: z.object({ effectId: z.string().min(1).max(64), startSeconds: z.number().min(0).max(3600).default(0), trimStartSeconds: z.number().min(0).max(60).default(0), durationSeconds: z.number().positive().max(60).optional(), volume: z.number().min(0).max(2).default(0.3), track: z.string().max(100).default("auto"), projectId }) }, async ({ effectId, startSeconds, trimStartSeconds, durationSeconds, volume, track: trackChoice, projectId: id }, ctx) => safe(async () => {
    const effect = findSoundEffect(effectId);
    if (!effect) throw new Error("Sound effect not found. Call list_sound_effects and use a listed ID.");
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    const { media } = await listMcpMedia(user, project.id);
    const extension = effect.file.toLowerCase().endsWith(".mp3") ? "mp3" : "wav";
    const mediaName = `sfx-${effect.id}.${extension}`;
    const existing = media.find((item) => item.name === mediaName && item.kind === "audio");
    const stored = existing ? null : await storeBuiltinEffect(user, project.id, effect);
    const mediaId = existing?.id ?? stored!.id;
    const asset = existing ? project.document.assets.find((item) => item.id === mediaId) ?? {
      id: mediaId, name: mediaName, key: `editor/${user}/${project.id}/${mediaId}/${mediaName}`, contentType: extension === "mp3" ? "audio/mpeg" : "audio/wav", size: existing.sizeBytes,
      durationInFrames: Math.round((existing.durationSec ?? effect.length) * project.document.frame.fps), createdAt: new Date().toISOString(),
    } : {
      id: stored!.id, name: stored!.name, key: stored!.key, contentType: stored!.contentType, size: stored!.size,
      durationInFrames: Math.round(stored!.duration * project.document.frame.fps), createdAt: stored!.createdAt,
    };
    let clipId = ""; let trackId = ""; let actualDuration = 0; let actualTrimStart = 0;
    const result = await writeMcpProject(user, project.id, (doc) => {
      actualTrimStart = Math.min(editorSecondsToFrame(trimStartSeconds, doc.frame.fps), Math.max(0, asset.durationInFrames - 1));
      actualDuration = Math.max(1, Math.min(asset.durationInFrames - actualTrimStart, editorSecondsToFrame(durationSeconds ?? (effect.length - trimStartSeconds), doc.frame.fps)));
      const startFrame = editorSecondsToFrame(startSeconds, doc.frame.fps);
      const audioTracks = doc.tracks.filter((track) => track.kind === "audio");
      let track = trackChoice && trackChoice !== "auto" && trackChoice !== "new-top" && trackChoice !== "new-bottom" ? audioTracks.find((candidate) => candidate.id === trackChoice) : undefined;
      if (trackChoice && !["auto", "new-top", "new-bottom"].includes(trackChoice) && !track) throw new Error("The requested track ID is not an audio track in this project.");
      if (!track && trackChoice === "auto") track = audioTracks.find((candidate) => !doc.clips.some((clip) => clip.trackId === candidate.id && startFrame < clip.startFrame + clip.durationInFrames && startFrame + actualDuration > clip.startFrame));
      const newTrack = !track ? { id: randomUUID(), name: `Audio ${audioTracks.length + 1}`, kind: "audio" as const } : null;
      track = track ?? newTrack!;
      clipId = randomUUID(); trackId = track.id;
      const tracks = doc.tracks.some((item) => item.id === track.id) ? doc.tracks : trackChoice === "new-top" ? [track, ...doc.tracks] : [...doc.tracks, track];
      return { ...doc, tracks, assets: doc.assets.some((item) => item.id === asset.id) ? doc.assets : [...doc.assets, asset], clips: [...doc.clips, { id: clipId, assetId: mediaId, trackId, startFrame, trimStartFrame: actualTrimStart, durationInFrames: actualDuration, volume: Math.min(2, volume) }] };
    });
    return `Added ${effect.name} to media and proposed it at ${startSeconds}s for ${(actualDuration / result.project.document.frame.fps).toFixed(2)}s (trim starts at ${(actualTrimStart / result.project.document.frame.fps).toFixed(2)}s; clip ${clipId}, track ${trackId}). Review draft ${result.draftId} in Studio.`;
  }));

  server.registerTool("add_clip", { title: "Add media to timeline", description: "Add an existing video, image, or audio asset from this project to the timeline. When the imported video/audio duration is unknown, provide durationSeconds; imported clips never silently default to a 5-second trim.", inputSchema: z.object({ assetId: z.string().min(1), startSeconds: z.number().min(0).optional(), durationSeconds: z.number().positive().max(7200).optional(), projectId }) }, async ({ assetId, startSeconds, durationSeconds: requestedDuration, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    let clipId = "";
    let insertedAt = 0;
    const result = await writeMcpProject(user, id, (doc) => {
      const asset = doc.assets.find((item) => item.id === assetId);
      if (!asset) throw new Error("Media asset not found in this project. Call get_project to see available asset IDs.");
      const kind = asset.contentType.startsWith("audio/") ? "audio" : "video";
      const track = doc.tracks.find((item) => item.kind === kind) ?? { id: randomUUID(), name: kind === "audio" ? "Audio 1" : "Video 1", kind };
      const isImage = asset.contentType.startsWith("image/");
      if (!asset.durationInFrames && !requestedDuration && !isImage) throw new Error("This imported media has no known duration. Supply durationSeconds to add_clip, or re-import it with durationSeconds.");
      const durationInFrames = Math.max(1, asset.durationInFrames || Math.round((requestedDuration ?? 5) * doc.frame.fps));
      const startFrame = startSeconds === undefined
        ? findNextOpenFrame(doc, track.id, durationInFrames, 0)
        : editorSecondsToFrame(startSeconds, doc.frame.fps);
      insertedAt = editorFrameToSeconds(startFrame, doc.frame.fps);
      clipId = randomUUID();
      return { ...doc, tracks: doc.tracks.some((item) => item.id === track.id) ? doc.tracks : [...doc.tracks, track], clips: [...doc.clips, { id: clipId, assetId, trackId: track.id, startFrame, trimStartFrame: 0, durationInFrames }] };
    });
    return `Added asset ${assetId} to ${result.project.title} at ${insertedAt}s (clip ${clipId}). Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("move_clip", { title: "Move timeline clip", description: "Move a clip (or the selected 'this' clip) to a timeline start time in seconds.", inputSchema: z.object({ clipId: z.string().min(1), startSeconds: z.number().min(0), projectId }) }, async ({ clipId, startSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    const result = await writeMcpProject(user, id, (doc) => {
      if (!doc.clips.some((clip) => clip.id === targetId)) throw new Error("Clip not found. Call get_project to see clip IDs.");
      return { ...doc, clips: doc.clips.map((clip) => clip.id === targetId ? { ...clip, startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps) } : clip) };
    });
    return `Moved clip ${targetId} to ${startSeconds}s in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("duplicate_clip", { title: "Duplicate timeline clip", description: "Duplicate an existing clip (or selected 'this' clip) immediately after its current timeline position.", inputSchema: z.object({ clipId: z.string().min(1), projectId }) }, async ({ clipId, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    let newId = "";
    const result = await writeMcpProject(user, id, (doc) => {
      const clip = doc.clips.find((item) => item.id === targetId);
      if (!clip) throw new Error("Clip not found. Call get_project to see clip IDs.");
      newId = randomUUID();
      return { ...doc, clips: [...doc.clips, { ...clip, id: newId, startFrame: findNextOpenFrame(doc, clip.trackId, clip.durationInFrames, clip.startFrame + clip.durationInFrames) }] };
    });
    return `Duplicated ${clipId} as ${newId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("split_clip", { title: "Split timeline clip", description: "Split a timeline clip (or selected 'this' clip) at an absolute timeline time in seconds. The split must be inside the clip.", inputSchema: z.object({ clipId: z.string().min(1), atSeconds: z.number().min(0), projectId }) }, async ({ clipId, atSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    let newId = "";
    const result = await writeMcpProject(user, id, (doc) => {
      const clip = doc.clips.find((item) => item.id === targetId);
      if (!clip) throw new Error("Clip not found. Call get_project to see clip IDs.");
      const offset = Math.round(atSeconds * doc.frame.fps) - clip.startFrame;
      if (offset < 1 || offset >= clip.durationInFrames) throw new Error("Split time must fall inside the selected clip on the timeline.");
      newId = randomUUID();
      return { ...doc, clips: doc.clips.flatMap((item) => item.id !== targetId ? [item] : [
        { ...item, durationInFrames: offset },
        { ...item, id: newId, startFrame: item.startFrame + offset, trimStartFrame: item.trimStartFrame + Math.round(offset * (item.playbackRate ?? 1)), durationInFrames: item.durationInFrames - offset },
      ]) };
    });
    return `Split ${clipId} at ${atSeconds}s; new clip ID is ${newId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("trim_clip", { title: "Trim timeline clip", description: "Change a clip's source in-point and duration. Values are seconds; duration must be positive.", inputSchema: z.object({ clipId: z.string().min(1), trimStartSeconds: z.number().min(0).optional(), durationSeconds: z.number().positive(), projectId }) }, async ({ clipId, trimStartSeconds, durationSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    const result = await writeMcpProject(user, id, (doc) => {
      const clip = doc.clips.find((item) => item.id === targetId);
      if (!clip) throw new Error("Clip not found. Call get_project to see clip IDs.");
      const asset = doc.assets.find((item) => item.id === clip.assetId);
      const trimStartFrame = trimStartSeconds === undefined ? clip.trimStartFrame : editorSecondsToFrame(trimStartSeconds, doc.frame.fps);
      const durationInFrames = Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps));
      if (asset && trimStartFrame + Math.ceil(durationInFrames * (clip.playbackRate ?? 1)) > asset.durationInFrames) throw new Error("The requested trim and playback speed extend past the source media duration.");
      return { ...doc, clips: doc.clips.map((item) => item.id === targetId ? { ...item, trimStartFrame, durationInFrames } : item) };
    });
    return `Updated timing for clip ${targetId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("update_clip", { title: "Update a timeline clip", description: "Update clip timing, playback speed, track, fit, volume, radius, transform, opacity, or rotation in one reviewable draft. Playback speed is 0.25x–4x; when only speed changes, the clip duration adjusts to preserve its source range. Times are seconds; omit unchanged fields.", inputSchema: z.object({ clipId: z.string().min(1), startSeconds: z.number().min(0).max(7200).optional(), durationSeconds: z.number().positive().max(7200).optional(), trimStartSeconds: z.number().min(0).max(7200).optional(), playbackRate: z.number().min(0.25).max(4).optional(), trackId: z.string().min(1).max(100).optional(), fit: z.enum(["cover", "contain", "fill"]).optional(), volume: z.number().min(0).max(2).optional(), radius: z.number().min(0).max(300).optional(), x: z.number().min(-100).max(100).optional(), y: z.number().min(-100).max(100).optional(), width: z.number().min(1).max(300).optional(), height: z.number().min(1).max(300).optional(), scale: z.number().min(0.1).max(5).optional(), rotation: z.number().min(-360).max(360).optional(), opacity: z.number().min(0).max(1).optional(), projectId }) }, async ({ clipId, projectId: id, ...changes }, ctx) => safe(async () => {
    if (Object.values(changes).every((value) => value === undefined)) throw new Error("Pass at least one clip field to update.");
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    const result = await writeMcpProject(user, id, (doc) => {
      const current = doc.clips.find((clip) => clip.id === targetId);
      if (!current) throw new Error("Clip not found. Call get_project to see clip IDs.");
      if (changes.trackId && !doc.tracks.some((track) => track.id === changes.trackId)) throw new Error("Track not found in this project. Call get_project to see valid track IDs.");
      const playbackRate = changes.playbackRate ?? current.playbackRate ?? 1;
      const durationInFrames = changes.durationSeconds !== undefined
        ? Math.max(1, editorSecondsToFrame(changes.durationSeconds, doc.frame.fps))
        : changes.playbackRate !== undefined
          ? Math.max(1, Math.round(current.durationInFrames * (current.playbackRate ?? 1) / playbackRate))
          : current.durationInFrames;
      const next = {
        ...current,
        ...(changes.startSeconds === undefined ? {} : { startFrame: editorSecondsToFrame(changes.startSeconds, doc.frame.fps) }),
        durationInFrames,
        ...(changes.trimStartSeconds === undefined ? {} : { trimStartFrame: editorSecondsToFrame(changes.trimStartSeconds, doc.frame.fps) }),
        playbackRate,
        ...(changes.trackId === undefined ? {} : { trackId: changes.trackId }),
        ...(changes.fit === undefined ? {} : { fit: changes.fit }),
        ...(changes.volume === undefined ? {} : { volume: changes.volume }),
        ...(changes.radius === undefined ? {} : { radius: changes.radius }),
      };
      const transformKeys = [changes.x, changes.y, changes.width, changes.height, changes.scale, changes.rotation, changes.opacity];
      const updated = transformKeys.some((value) => value !== undefined) ? {
        ...next,
        transform: { x: changes.x ?? current.transform?.x ?? 0, y: changes.y ?? current.transform?.y ?? 0, width: changes.width ?? current.transform?.width ?? 100, height: changes.height ?? current.transform?.height ?? 100, scale: changes.scale ?? current.transform?.scale ?? 1, rotation: changes.rotation ?? current.transform?.rotation ?? 0, opacity: changes.opacity ?? current.transform?.opacity ?? 1 },
      } : next;
      const asset = doc.assets.find((item) => item.id === updated.assetId);
      if (changes.playbackRate !== undefined && asset && editorAssetKind(asset) === "image") throw new Error("Playback speed is available for video and audio clips, not still images.");
      if (asset?.durationInFrames && updated.trimStartFrame + Math.ceil(updated.durationInFrames * (updated.playbackRate ?? 1)) > asset.durationInFrames) throw new Error("The requested trim and playback speed exceed the source media duration.");
      return { ...doc, clips: doc.clips.map((clip) => clip.id === targetId ? updated : clip) };
    });
    return `Updated clip ${targetId} in ${result.project.title}. Pending review draft ${result.draftId}; inspect the draft before applying.`;
  }));

  server.registerTool("set_clip_style", { title: "Style a media clip", description: "Update visual fit, corner radius, opacity, scale, position, audio volume, color grading, or video green-screen keying. Chroma-key options include a key color, similarity, edge softness, spill suppression, an optional project media background or solid background color, and background X/Y positioning. Brightness and contrast accept multipliers from 0.25 to 2; saturation accepts 0 to 2. For all three, 1 is unchanged. Percent positions are relative to the canvas.", inputSchema: z.object({ clipId: z.string().min(1), fit: z.enum(["cover", "contain", "fill"]).optional(), radius: z.number().min(0).max(300).optional(), volume: z.number().min(0).max(1).optional(), brightness: z.number().min(0.25).max(2).optional(), contrast: z.number().min(0.25).max(2).optional(), saturation: z.number().min(0).max(2).optional(), greenScreenEnabled: z.boolean().optional(), keyColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), similarity: z.number().min(0.02).max(0.7).optional(), softness: z.number().min(0.02).max(0.45).optional(), spillSuppression: z.number().min(0).max(1).optional(), backgroundAssetId: z.string().min(1).nullable().optional(), backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), backgroundX: z.number().min(0).max(100).optional(), backgroundY: z.number().min(0).max(100).optional(), x: z.number().min(-100).max(100).optional(), y: z.number().min(-100).max(100).optional(), width: z.number().min(1).max(300).optional(), height: z.number().min(1).max(300).optional(), scale: z.number().min(0.1).max(5).optional(), rotation: z.number().min(-360).max(360).optional(), opacity: z.number().min(0).max(1).optional(), projectId }) }, async ({ clipId, projectId: id, ...style }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    if (Object.values(style).every((value) => value === undefined)) throw new Error("Choose at least one clip style value to update.");
    const result = await writeMcpProject(user, id, (doc) => {
      if (!doc.clips.some((clip) => clip.id === targetId)) throw new Error("Clip not found. Call get_project to see clip IDs.");
      return { ...doc, clips: doc.clips.map((clip) => {
        if (clip.id !== targetId) return clip;
        const asset = doc.assets.find((item) => item.id === clip.assetId);
        if ([style.brightness, style.contrast, style.saturation].some((value) => value !== undefined) && asset && editorAssetKind(asset) === "audio") {
          throw new Error("Color grading is available for video and image clips, not audio clips.");
        }
        const hasGreenScreen = [style.greenScreenEnabled, style.keyColor, style.similarity, style.softness, style.spillSuppression, style.backgroundAssetId, style.backgroundColor, style.backgroundX, style.backgroundY].some((value) => value !== undefined);
        if (hasGreenScreen && (!asset || editorAssetKind(asset) !== "video")) throw new Error("Green-screen keying is available on video clips only.");
        if (style.backgroundAssetId) {
          const background = doc.assets.find((item) => item.id === style.backgroundAssetId);
          if (!background || background.id === clip.assetId || editorAssetKind(background) === "audio") throw new Error("Choose a different video or image asset from this project as the green-screen background.");
        }
        const current = clip.transform ?? { x: 0, y: 0, width: 100, height: 100, scale: 1, rotation: 0, opacity: 1 };
        const hasTransform = [style.x, style.y, style.width, style.height, style.scale, style.rotation, style.opacity].some((value) => value !== undefined);
        const hasColorGrade = [style.brightness, style.contrast, style.saturation].some((value) => value !== undefined);
        const currentGrade = clip.colorGrade ?? { brightness: 1, contrast: 1, saturation: 1 };
        const currentGreenScreen = getEditorClipGreenScreen(clip);
        const hasKeyParameters = [style.keyColor, style.similarity, style.softness, style.spillSuppression, style.backgroundAssetId, style.backgroundColor, style.backgroundX, style.backgroundY].some((value) => value !== undefined);
        return {
          ...clip,
          ...(style.fit === undefined ? {} : { fit: style.fit }),
          ...(style.radius === undefined ? {} : { radius: style.radius }),
          ...(style.volume === undefined ? {} : { volume: style.volume }),
          ...(hasColorGrade ? { colorGrade: { ...currentGrade, ...(style.brightness === undefined ? {} : { brightness: style.brightness }), ...(style.contrast === undefined ? {} : { contrast: style.contrast }), ...(style.saturation === undefined ? {} : { saturation: style.saturation }) } } : {}),
          ...(hasKeyParameters || style.greenScreenEnabled !== undefined ? { greenScreen: {
            ...currentGreenScreen,
            enabled: style.greenScreenEnabled ?? (hasKeyParameters || currentGreenScreen.enabled),
            ...(style.keyColor === undefined ? {} : { keyColor: style.keyColor }),
            ...(style.similarity === undefined ? {} : { similarity: style.similarity }),
            ...(style.softness === undefined ? {} : { softness: style.softness }),
            ...(style.spillSuppression === undefined ? {} : { spill: style.spillSuppression }),
            ...(style.backgroundAssetId === undefined ? {} : { backgroundAssetId: style.backgroundAssetId ?? undefined }),
            ...(style.backgroundColor === undefined ? {} : { backgroundColor: style.backgroundColor }),
            ...(style.backgroundX === undefined && style.backgroundY === undefined ? {} : { backgroundPosition: { ...currentGreenScreen.backgroundPosition, ...(style.backgroundX === undefined ? {} : { x: style.backgroundX }), ...(style.backgroundY === undefined ? {} : { y: style.backgroundY }) } }),
          } } : {}),
          ...(hasTransform ? { transform: { ...current, ...(style.x === undefined ? {} : { x: style.x }), ...(style.y === undefined ? {} : { y: style.y }), ...(style.width === undefined ? {} : { width: style.width }), ...(style.height === undefined ? {} : { height: style.height }), ...(style.scale === undefined ? {} : { scale: style.scale }), ...(style.rotation === undefined ? {} : { rotation: style.rotation }), ...(style.opacity === undefined ? {} : { opacity: style.opacity }) } } : {}),
        };
      }) };
    });
    return `Updated style for clip ${targetId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("delete_clip", { title: "Remove timeline clip", description: "Remove a clip (or selected 'this' clip) from the project timeline. This does not delete the media asset from S3 or the media library.", inputSchema: z.object({ clipId: z.string().min(1), projectId }) }, async ({ clipId, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveClipTarget(user, id, clipId);
    const result = await writeMcpProject(user, id, (doc) => {
      if (!doc.clips.some((clip) => clip.id === targetId)) throw new Error("Clip not found. Call get_project to see clip IDs.");
      return { ...doc, clips: doc.clips.filter((clip) => clip.id !== targetId) };
    });
    return `Removed clip ${targetId} from ${result.project.title}; the media file remains in the library. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("add_text", { title: "Add text or caption", description: "Add a styled text layer or caption to the timeline. startSeconds and durationSeconds are seconds.", inputSchema: z.object({ text: z.string().trim().min(1).max(1000), startSeconds: z.number().min(0).default(0), durationSeconds: z.number().positive().max(600).default(5), kind: z.enum(["text", "caption"]).default("text"), projectId }) }, async ({ text, startSeconds, durationSeconds, kind, projectId: id }, ctx) => safe(async () => {
    let overlayId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      overlayId = randomUUID();
      const durationInFrames = Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps));
      const overlay: EditorOverlay = { id: overlayId, elementId: kind === "caption" ? "kinetic-caption" : "title", kind, category: kind === "caption" ? "Titles" : "Titles", name: kind === "caption" ? "Caption" : "Text", text, subtitle: "", startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), durationInFrames, fontFamily: "Inter", fontSize: 72, fontWeight: 700, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent", align: "center", placement: kind === "caption" ? "bottom" : "center", captions: kind === "caption" ? captionCues(text, durationInFrames, doc.frame.fps) : [] };
      return { ...doc, overlays: [...doc.overlays, overlay] };
    });
    return `Added ${kind} layer ${overlayId} to ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("add_remotion_animation", { title: "Create a Remotion animation layer", description: "Add a custom per-frame Canvas 2D animation to the project's Remotion lane as a reviewable draft. The validated code body receives ctx, t (timeline-local seconds), u (0–1 progress), w/h (canvas size), p (read-only parameters), and M helpers. Use deterministic drawing with ctx paths/text/gradients and the safe M easing helpers; do not write React/JSX, browser APIs, imports, or async code. Inspect entrance, hold, and exit with render_frames.", inputSchema: z.object({ name: z.string().trim().min(1).max(100), code: z.string().min(1).max(MAX_CODE_BYTES), startSeconds: z.number().min(0).max(1800).default(0), durationSeconds: z.number().positive().max(600).default(4), layout: z.enum(["full", "title", "caption", "lower-third", "square", "callout"]).default("full"), x: z.number().min(0).max(100).default(50), y: z.number().min(0).max(100).default(50), projectId }) }, async ({ name, code, startSeconds, durationSeconds, layout, x, y, projectId: id }, ctx) => safe(async () => {
    const issue = validateCode(code);
    if (issue) throw new Error(`Remotion animation code is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    let overlayId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      if (startSeconds + durationSeconds > 1800) throw new Error("A Remotion animation must finish within the 30-minute editor preview limit.");
      overlayId = randomUUID();
      const durationInFrames = Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps));
      const overlay: EditorOverlay = {
        id: overlayId, elementId: "remotion-inline-code", kind: "element", category: "Motion Graphics", name,
        text: "", subtitle: "", startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), durationInFrames,
        fontFamily: "Inter", fontSize: 48, fontWeight: 600, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent",
        align: "center", placement: "center", position: { x, y }, captions: [], engine: "remotion", code, params: {}, paramsSchema: [], fonts: [], layout,
      };
      return { ...doc, overlays: [...doc.overlays, overlay] };
    });
    return `Created Remotion animation ${name} (${overlayId}) as pending draft ${result.draftId}. Use render_frames to inspect it, then apply or discard it in Studio.`;
  }));

  server.registerTool("update_remotion_animation", { title: "Revise a Remotion animation layer", description: "Update validated Canvas 2D source, timing, layout, or position of a Remotion animation already on the project timeline. The result is a reviewable draft.", inputSchema: z.object({ overlayId: z.string().uuid(), name: z.string().trim().min(1).max(100).optional(), code: z.string().min(1).max(MAX_CODE_BYTES).optional(), startSeconds: z.number().min(0).max(1800).optional(), durationSeconds: z.number().positive().max(600).optional(), layout: z.enum(["full", "title", "caption", "lower-third", "square", "callout"]).optional(), x: z.number().min(0).max(100).optional(), y: z.number().min(0).max(100).optional(), projectId }) }, async ({ overlayId, projectId: id, ...changes }, ctx) => safe(async () => {
    if (Object.values(changes).every((value) => value === undefined)) throw new Error("Choose at least one Remotion animation value to update.");
    if (changes.code !== undefined) {
      const issue = validateCode(changes.code);
      if (issue) throw new Error(`Remotion animation code is invalid at line ${issue.line}, column ${issue.column}: ${issue.message}`);
    }
    const user = userId(ctx);
    const targetId = await resolveOverlayTarget(user, id, overlayId);
    const result = await writeMcpProject(user, id, (doc) => {
      const target = doc.overlays.find((overlay) => overlay.id === targetId && overlay.engine === "remotion" && typeof overlay.code === "string");
      if (!target) throw new Error("Remotion animation not found. Read the project timeline and use a Remotion code overlay ID.");
      const startFrame = changes.startSeconds === undefined ? target.startFrame : editorSecondsToFrame(changes.startSeconds, doc.frame.fps);
      const durationInFrames = changes.durationSeconds === undefined ? target.durationInFrames : Math.max(1, editorSecondsToFrame(changes.durationSeconds, doc.frame.fps));
      if (startFrame + durationInFrames > 1800 * doc.frame.fps) throw new Error("A Remotion animation must finish within the 30-minute editor preview limit.");
      return { ...doc, overlays: doc.overlays.map((overlay) => overlay.id === targetId ? {
        ...overlay,
        ...(changes.name === undefined ? {} : { name: changes.name }),
        ...(changes.code === undefined ? {} : { code: changes.code }),
        ...(changes.layout === undefined ? {} : { layout: changes.layout }),
        startFrame,
        durationInFrames,
        ...((changes.x === undefined && changes.y === undefined) ? {} : { position: { x: changes.x ?? overlay.position?.x ?? 50, y: changes.y ?? overlay.position?.y ?? 50 } }),
      } : overlay) };
    });
    return `Updated Remotion animation ${targetId}. Pending draft ${result.draftId}; inspect it with render_frames, then apply or discard it in Studio.`;
  }));

  server.registerTool("add_motion_graphic", { title: "Add a HyperFrames motion graphic", description: "Add the supported animated kinetic-title graphic to the timeline as a reviewable draft. The preview follows the editor playhead. Times are seconds; x and y set the title's center point as canvas percentages measured from the top-left.", inputSchema: z.object({ text: z.string().trim().min(1).max(500), startSeconds: z.number().min(0).max(1800).default(0), durationSeconds: z.number().positive().max(600).default(4), color: z.string().regex(/^#[0-9a-f]{6}$/i).default("#ffffff"), accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).default("#ccff00"), x: z.number().min(0).max(100).default(50), y: z.number().min(0).max(100).default(50), projectId }) }, async ({ text, startSeconds, durationSeconds, color, accentColor, x, y, projectId: id }, ctx) => safe(async () => {
    let overlayId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      if (startSeconds + durationSeconds > 1800) throw new Error("A HyperFrames motion graphic must finish within the 30-minute editor preview limit.");
      overlayId = randomUUID();
      const durationInFrames = Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps));
      const overlay: EditorOverlay = {
        id: overlayId,
        elementId: "hyperframes-kinetic-title",
        kind: "element",
        category: "Motion Graphics",
        name: "Kinetic Title",
        text,
        subtitle: "",
        startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps),
        durationInFrames,
        fontFamily: "Arial",
        fontSize: 96,
        fontWeight: 800,
        color,
        accentColor,
        backgroundColor: "transparent",
        align: "center",
        placement: "center",
        position: { x, y },
        captions: [],
        engine: "hyperframes",
        hyperframes: { template: "kinetic-title" },
      };
      return { ...doc, overlays: [...doc.overlays, overlay] };
    });
    return `Added HyperFrames kinetic title ${overlayId} to ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet. Apply the draft to the project to see the animated preview follow the playhead, or discard the draft.`;
  }));

  server.registerTool("add_hyperframes_animation", { title: "Create a custom HyperFrames animation", description: "Create a custom HTML/SVG + CSS + GSAP animation as a reviewable timeline draft. Write markup using only inline div/span/text/SVG (no scripts, links, or external assets). CSS selectors are scoped to the layer. In animation code use root (the layer element) and tl (its local GSAP timeline); use direct finite calls such as tl.fromTo(root.querySelector('.title'), {...}, {...}, 0). The code is statically checked and cannot use loops, callbacks, imports, network, browser globals, or external assets. Tween objects support duration/ease and visual properties such as x/y, scale, rotation, opacity, color, fill, stroke, SVG strokeDasharray/strokeDashoffset for line-draw motion, width, height, and shadows; arbitrary DOM attributes, URLs, CSS injection, and GSAP plugins are refused. Tween positions are seconds relative to the layer start. x/y locate the layer center in canvas percentages: a full-width top 30% panel uses x=50, y=15, widthPercent=100, heightPercent=30. Valid pattern: markup `<svg viewBox='0 0 100 100'><circle class='ring' cx='50' cy='50' r='38' fill='none' stroke='#ccff00'/><text class='headline' x='50' y='56' text-anchor='middle' fill='#ffffff'>TITLE</text></svg>`, CSS `.headline{font-size:10px;font-weight:700}`, animation `tl.fromTo(root.querySelector('.ring'),{opacity:0,scale:.4,rotation:-90},{opacity:1,scale:1,rotation:0,duration:.7,ease:'back.out(1.7)'},0);tl.fromTo(root.querySelector('.headline'),{opacity:0,y:24},{opacity:1,y:0,duration:.45,ease:'power3.out'},.2);`. For polished motion graphics, create multiple named child objects (use SVG for precise icons/lines/shapes), animate those children independently with staggered finite tl.fromTo/tl.to calls, establish a clear visual hierarchy, keep requested wording concise and readable, hold the complete design long enough to read, and resolve all motion before durationSeconds. Do not satisfy a motion-graphic request with only a text fade or a static card. Inspect draft frames at the entrance, mid-animation, hold, and exit using render_frames before reporting completion.", inputSchema: z.object({ name: z.string().trim().min(1).max(100), markup: z.string().min(1).max(24_000), css: z.string().max(16_000).default(""), animation: z.string().min(1).max(16_000), startSeconds: z.number().min(0).max(1800).default(0), durationSeconds: z.number().positive().max(600).default(4), x: z.number().min(0).max(100).default(50), y: z.number().min(0).max(100).default(50), widthPercent: z.number().min(5).max(100).default(100), heightPercent: z.number().min(5).max(100).default(30), projectId }) }, async ({ name, markup, css, animation, startSeconds, durationSeconds, x, y, widthPercent, heightPercent, projectId: id }, ctx) => safe(async () => {
    validateHyperframesAnimation({ markup, css, animation, durationSeconds });
    let overlayId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      if (startSeconds + durationSeconds > 1800) throw new Error("A custom HyperFrames animation must finish within the 30-minute editor preview limit.");
      overlayId = randomUUID();
      const overlay: EditorOverlay = {
        id: overlayId, elementId: "hyperframes-custom-code", kind: "element", category: "Motion Graphics", name,
        text: name, subtitle: "", startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), durationInFrames: Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps)),
        fontFamily: "Arial", fontSize: 48, fontWeight: 700, color: "#ffffff", accentColor: "#ccff00", backgroundColor: "transparent",
        align: "center", placement: "center", position: { x, y }, captions: [], engine: "hyperframes",
        hyperframes: { template: "custom-code", markup, css, animation, widthPercent, heightPercent },
      };
      return { ...doc, overlays: [...doc.overlays, overlay] };
    });
    return `Created custom HyperFrames animation ${name} (${overlayId}) at ${startSeconds}s for ${durationSeconds}s as pending draft ${result.draftId}. Before presenting it, read the hyperframes-motion-graphic brief, inspect the entrance, key motion, hold, and exit with render_frames, then revise through update_hyperframes_animation if those frames do not show a complete, readable multi-beat design. The draft stays pending until the user applies it or discards it.`;
  }));

  server.registerTool("update_hyperframes_animation", { title: "Revise a custom HyperFrames animation", description: "Revise the source, layout, or timing of an existing custom HyperFrames timeline layer. Read get_project first and pass its overlay ID. The replacement source is validated and saved only to a reviewable draft.", inputSchema: z.object({ overlayId: z.string().uuid(), name: z.string().trim().min(1).max(100).optional(), markup: z.string().min(1).max(24_000).optional(), css: z.string().max(16_000).optional(), animation: z.string().min(1).max(16_000).optional(), startSeconds: z.number().min(0).max(1800).optional(), durationSeconds: z.number().positive().max(600).optional(), x: z.number().min(0).max(100).optional(), y: z.number().min(0).max(100).optional(), widthPercent: z.number().min(5).max(100).optional(), heightPercent: z.number().min(5).max(100).optional(), projectId }) }, async ({ overlayId, projectId: id, ...changes }, ctx) => safe(async () => {
    const user = userId(ctx);
    const result = await writeMcpProject(user, id, (doc) => {
      const current = doc.overlays.find((overlay) => overlay.id === overlayId && overlay.hyperframes?.template === "custom-code");
      if (!current?.hyperframes || current.hyperframes.template !== "custom-code") throw new Error("Custom HyperFrames animation not found. Call get_project and use a custom animation overlay ID.");
      const hyperframes = { ...current.hyperframes, markup: changes.markup ?? current.hyperframes.markup, css: changes.css ?? current.hyperframes.css, animation: changes.animation ?? current.hyperframes.animation, widthPercent: changes.widthPercent ?? current.hyperframes.widthPercent, heightPercent: changes.heightPercent ?? current.hyperframes.heightPercent };
      const durationInFrames = changes.durationSeconds === undefined ? current.durationInFrames : Math.max(1, editorSecondsToFrame(changes.durationSeconds, doc.frame.fps));
      validateHyperframesAnimation({ ...hyperframes, durationSeconds: durationInFrames / doc.frame.fps });
      const startFrame = changes.startSeconds === undefined ? current.startFrame : editorSecondsToFrame(changes.startSeconds, doc.frame.fps);
      if (startFrame + durationInFrames > 1800 * doc.frame.fps) throw new Error("A custom HyperFrames animation must finish within the 30-minute editor preview limit.");
      return { ...doc, overlays: doc.overlays.map((overlay) => overlay.id === overlayId ? { ...overlay, name: changes.name ?? overlay.name, text: changes.name ?? overlay.text, startFrame, durationInFrames, position: { x: changes.x ?? overlay.position?.x ?? 50, y: changes.y ?? overlay.position?.y ?? 50 }, hyperframes } : overlay) };
    });
    return `Updated custom HyperFrames animation ${overlayId}. Pending review draft ${result.draftId}; preview it and apply or discard the draft.`;
  }));

  server.registerTool("update_text", { title: "Update text or caption", description: "Update the wording or timing of a text/caption overlay (use 'this' for the selected overlay).", inputSchema: z.object({ overlayId: z.string().min(1), text: z.string().trim().min(1).max(1000).optional(), startSeconds: z.number().min(0).optional(), durationSeconds: z.number().positive().max(600).optional(), projectId }) }, async ({ overlayId, text, startSeconds, durationSeconds, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveOverlayTarget(user, id, overlayId);
    const result = await writeMcpProject(user, id, (doc) => {
      const target = doc.overlays.find((overlay) => overlay.id === targetId);
      if (!target) throw new Error("Text overlay not found. Call get_project to see overlay IDs.");
      if (target.hyperframes?.template === "custom-code") throw new Error("This is a custom-code animation layer. Use update_hyperframes_animation to change its markup, CSS, animation, or timing.");
      return { ...doc, overlays: doc.overlays.map((overlay) => {
        if (overlay.id !== targetId) return overlay;
        const nextText = text ?? overlay.text;
        const nextStart = startSeconds === undefined ? overlay.startFrame : editorSecondsToFrame(startSeconds, doc.frame.fps);
        const nextDuration = durationSeconds === undefined ? overlay.durationInFrames : Math.max(1, editorSecondsToFrame(durationSeconds, doc.frame.fps));
        if (overlay.hyperframes && nextStart + nextDuration > 1800 * doc.frame.fps) throw new Error("HyperFrames kinetic titles must finish within the 30-minute editor preview limit.");
        return { ...overlay, ...(text === undefined ? {} : { text }), ...(startSeconds === undefined ? {} : { startFrame: nextStart }), durationInFrames: nextDuration, ...(overlay.kind === "caption" && (text !== undefined || durationSeconds !== undefined) ? { captions: captionCues(nextText, nextDuration, doc.frame.fps) } : {}) };
      }) };
    });
    return `Updated text layer ${targetId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("style_text", { title: "Style text or caption", description: "Change typography, colors, alignment, placement, or canvas position for a text/caption overlay. x and y locate its center point as percentages measured from the canvas top-left.", inputSchema: z.object({ overlayId: z.string().min(1), fontFamily: z.string().trim().min(1).max(80).optional(), fontSize: z.number().min(8).max(400).optional(), fontWeight: z.number().min(100).max(900).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), align: z.enum(["left", "center", "right"]).optional(), placement: z.enum(["center", "below-center", "bottom", "top-left", "lower-third"]).optional(), x: z.number().min(0).max(100).optional(), y: z.number().min(0).max(100).optional(), projectId }) }, async ({ overlayId, projectId: id, ...style }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveOverlayTarget(user, id, overlayId);
    if (Object.values(style).every((value) => value === undefined)) throw new Error("Choose at least one text style value to update.");
    const result = await writeMcpProject(user, id, (doc) => {
      const target = doc.overlays.find((overlay) => overlay.id === targetId);
      if (!target) throw new Error("Text overlay not found. Call get_project to see overlay IDs.");
      if (target.hyperframes?.template === "custom-code") throw new Error("This is a custom-code animation layer. Use update_hyperframes_animation to revise its source or layout.");
      if (target.hyperframes && [style.backgroundColor, style.placement].some((value) => value !== undefined)) {
        throw new Error("HyperFrames kinetic titles currently support font family, font size, weight, text/accent colors, alignment, and canvas position; background color and preset placement are not supported.");
      }
      return { ...doc, overlays: doc.overlays.map((overlay) => overlay.id !== targetId ? overlay : { ...overlay, ...(style.fontFamily === undefined ? {} : { fontFamily: style.fontFamily }), ...(style.fontSize === undefined ? {} : { fontSize: style.fontSize }), ...(style.fontWeight === undefined ? {} : { fontWeight: style.fontWeight }), ...(style.color === undefined ? {} : { color: style.color }), ...(style.accentColor === undefined ? {} : { accentColor: style.accentColor }), ...(style.backgroundColor === undefined ? {} : { backgroundColor: style.backgroundColor }), ...(style.align === undefined ? {} : { align: style.align }), ...(style.placement === undefined ? {} : { placement: style.placement }), ...((style.x === undefined && style.y === undefined) ? {} : { position: { x: style.x ?? overlay.position?.x ?? 50, y: style.y ?? overlay.position?.y ?? 50 } }) }) };
    });
    return `Updated style for text layer ${targetId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("delete_text", { title: "Remove text or caption", description: "Remove a text/caption overlay (use 'this' for the selected overlay).", inputSchema: z.object({ overlayId: z.string().min(1), projectId }) }, async ({ overlayId, projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx); const targetId = await resolveOverlayTarget(user, id, overlayId);
    const result = await writeMcpProject(user, id, (doc) => {
      if (!doc.overlays.some((overlay) => overlay.id === targetId)) throw new Error("Text overlay not found. Call get_project to see overlay IDs.");
      return { ...doc, overlays: doc.overlays.filter((overlay) => overlay.id !== targetId) };
    });
    return `Removed text layer ${targetId} from ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("add_section", { title: "Add timeline section", description: "Add a named timeline marker/section. Times are seconds from project start.", inputSchema: z.object({ name: z.string().trim().min(1).max(100), startSeconds: z.number().min(0), endSeconds: z.number().positive(), projectId }) }, async ({ name, startSeconds, endSeconds, projectId: id }, ctx) => safe(async () => {
    let sectionId = "";
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      if (endSeconds <= startSeconds) throw new Error("Section end must be after its start.");
      sectionId = randomUUID();
      return { ...doc, sections: [...doc.sections, { id: sectionId, name, startFrame: editorSecondsToFrame(startSeconds, doc.frame.fps), endFrame: editorSecondsToFrame(endSeconds, doc.frame.fps), color: "#8b5cf6" }] };
    });
    return `Added section â€œ${name}â€ (${sectionId}) to ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("update_section", { title: "Update timeline section", description: "Rename or change the timing of a timeline section.", inputSchema: z.object({ sectionId: z.string().min(1), name: z.string().trim().min(1).max(100).optional(), startSeconds: z.number().min(0).optional(), endSeconds: z.number().positive().optional(), projectId }) }, async ({ sectionId, name, startSeconds, endSeconds, projectId: id }, ctx) => safe(async () => {
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      const section = doc.sections.find((item) => item.id === sectionId);
      if (!section) throw new Error("Section not found. Call get_project to see section IDs.");
      const startFrame = startSeconds === undefined ? section.startFrame : editorSecondsToFrame(startSeconds, doc.frame.fps);
      const endFrame = endSeconds === undefined ? section.endFrame : Math.round(endSeconds * doc.frame.fps);
      if (endFrame <= startFrame) throw new Error("Section end must be after its start.");
      return { ...doc, sections: doc.sections.map((item) => item.id === sectionId ? { ...item, ...(name === undefined ? {} : { name }), startFrame, endFrame } : item) };
    });
    return `Updated section ${sectionId} in ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("delete_section", { title: "Delete timeline section", description: "Remove a timeline marker/section.", inputSchema: z.object({ sectionId: z.string().min(1), projectId }) }, async ({ sectionId, projectId: id }, ctx) => safe(async () => {
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      if (!doc.sections.some((item) => item.id === sectionId)) throw new Error("Section not found. Call get_project to see section IDs.");
      return { ...doc, sections: doc.sections.filter((item) => item.id !== sectionId) };
    });
    return `Removed section ${sectionId} from ${result.project.title}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("set_project_format", { title: "Change project format", description: "Change the editor canvas to landscape, portrait, or square.", inputSchema: z.object({ format: z.enum(["16:9", "9:16", "1:1"]), projectId }) }, async ({ format, projectId: id }, ctx) => safe(async () => {
    const result = await writeMcpProject(userId(ctx), id, (doc) => {
      const dimensions = format === "9:16" ? { width: 1080, height: 1920 } : format === "1:1" ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 };
      return { ...doc, format, frame: { ...dimensions, fps: doc.frame.fps } };
    });
    return `Changed ${result.project.title} to ${format}. Pending review draft ${result.draftId}; no saved project change has been made yet.`;
  }));

  server.registerTool("request_export", { title: "Export the saved editor project", description: "Queue the latest saved project snapshot for MP4 export. Pending MCP drafts must first be applied in Studio. Exports render up to 70 seconds and reserve 100 credits; repeated requests for the same snapshot reuse the existing export.", inputSchema: z.object({ projectId }) }, async ({ projectId: id }, ctx) => safe(async () => {
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    if (await getMcpDraft(user, project.id)) throw new Error("Apply or discard the pending MCP draft in Studio before requesting export.");
    const queued = await queueEditorExport({ userId: user, projectId: project.id });
    return JSON.stringify({ projectId: project.id, export: queued.export, status: queued.export.status, message: queued.export.status === "completed" ? "This saved snapshot is already exported." : "Export queued. Use get_export_status to follow progress." });
  }));

  server.registerTool("get_export_status", { title: "Check editor export status", description: "Read the latest or requested export for an owner-scoped editor project. A completed export includes a short-lived download URL.", inputSchema: z.object({ projectId, exportId: z.string().uuid().optional() }) }, async ({ projectId: id, exportId }, ctx) => safe(async () => {
    const user = userId(ctx);
    const project = await getMcpProject(user, id);
    const status = await getEditorExportStatus({ userId: user, projectId: project.id, ...(exportId ? { exportId } : {}) });
    return JSON.stringify(status);
  }));
}
