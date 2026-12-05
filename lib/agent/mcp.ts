import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEditorDocument, type EditorDocument } from "@/lib/editor/document";
import { studioDatabase } from "@/lib/supabase/admin";

export type StudioMcpKey = {
  id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  token_hash: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
};

const db = async () => await studioDatabase() as unknown as SupabaseClient;
export const hashMcpToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function createMcpToken() {
  const token = `studio_mcp_${randomBytes(32).toString("base64url")}`;
  return { token, prefix: token.slice(0, 21), hash: hashMcpToken(token) };
}

export async function findMcpKey(token: string): Promise<StudioMcpKey | null> {
  if (!token.startsWith("studio_mcp_") || token.length > 100) return null;
  const supabase = await db();
  const { data, error } = await supabase.from("editor_agent_api_keys").select("*")
    .eq("token_prefix", token.slice(0, 21)).eq("token_hash", hashMcpToken(token))
    .is("revoked_at", null).maybeSingle();
  if (error) throw error;
  const key = data as StudioMcpKey | null;
  if (!key || (key.expires_at && Date.parse(key.expires_at) <= Date.now())) return null;
  return key;
}

export async function touchMcpKey(keyId: string) {
  const supabase = await db();
  const { data, error } = await supabase.rpc("consume_editor_agent_request", { p_key_id: keyId });
  if (error) throw error;
  return data === true;
}

export async function listMcpProjects(userId: string) {
  const supabase = await db();
  const { data, error } = await supabase.from("editor_projects").select("id,title,created_at,updated_at")
    .eq("user_id", userId).order("updated_at", { ascending: false }).limit(100);
  if (error) throw error;
  return data ?? [];
}

export async function createMcpProject(userId: string, title: string, format: "16:9" | "9:16" | "1:1") {
  const dimensions = format === "9:16" ? { width: 1080, height: 1920 } : format === "1:1" ? { width: 1080, height: 1080 } : { width: 1920, height: 1080 };
  const supabase = await db();
  const { data, error } = await supabase.from("editor_projects").insert({
    user_id: userId,
    title,
    document: { version: 1, format, frame: { ...dimensions, fps: 30 }, tracks: [], assets: [], clips: [], overlays: [], sections: [] },
  }).select("id,title,created_at,updated_at").single();
  if (error) throw error;
  return data;
}

export async function updateMcpProjectName(userId: string, projectId: string | undefined, title: string) {
  const project = await getMcpProject(userId, projectId);
  const supabase = await db();
  const { data, error } = await supabase.from("editor_projects").update({ title, updated_at: new Date().toISOString() })
    .eq("id", project.id).eq("user_id", userId).select("id,title,updated_at").maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Project not found. Use list_projects to choose a project you own.");
  return data;
}

export async function getMcpProject(userId: string, projectId?: string) {
  const supabase = await db();
  if (!projectId) {
    const { data: session, error: sessionError } = await supabase.from("editor_agent_sessions").select("project_id").eq("user_id", userId).maybeSingle();
    if (sessionError) throw sessionError;
    if (session?.project_id) projectId = session.project_id;
  }
  let query = supabase.from("editor_projects").select("id,title,document,created_at,updated_at").eq("user_id", userId);
  if (projectId) query = query.eq("id", projectId);
  else query = query.order("updated_at", { ascending: false });
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Project not found. Use list_projects to choose a project you own.");
  return { ...data, document: normalizeEditorDocument(data.document) };
}

export async function getMcpSelection(userId: string) {
  const supabase = await db();
  const { data, error } = await supabase.from("editor_agent_sessions").select("project_id,selected_clip_id,selected_overlay_id,updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getMcpDraft(userId: string, projectId: string) {
  const supabase = await db();
  const { data, error } = await supabase.from("editor_agent_drafts").select("id,project_id,base_updated_at,proposed_document,change_summary,status,created_at,updated_at")
    .eq("user_id", userId).eq("project_id", projectId).eq("status", "pending").maybeSingle();
  if (error) throw error;
  return data;
}

export async function writeMcpProject(userId: string, projectId: string | undefined, mutate: (doc: EditorDocument) => EditorDocument) {
  const project = await getMcpProject(userId, projectId);
  const supabase = await db();
  const { data: existing, error: existingError } = await supabase.from("editor_agent_drafts").select("id,base_updated_at,proposed_document,updated_at")
    .eq("user_id", userId).eq("project_id", project.id).eq("status", "pending").maybeSingle();
  if (existingError) throw existingError;
  if (existing && existing.base_updated_at !== project.updated_at) {
    throw new Error("The saved project changed after this draft was started. Refresh the editor and ask Claude to prepare a fresh draft.");
  }
  const startingDocument = existing ? normalizeEditorDocument(existing.proposed_document) : project.document;
  const next = normalizeEditorDocument(mutate(startingDocument));
  if (next.assets.some((asset) => !asset.key.startsWith(`editor/${userId}/${project.id}/`))) {
    throw new Error("Edit rejected because it referenced media outside this project.");
  }
  if ((next.fonts ?? []).some((font) => !font.key.startsWith(`editor-fonts/${userId}/${project.id}/${font.id}/`))) {
    throw new Error("Edit rejected because it referenced a font outside this project.");
  }
  const motionTitles = next.overlays.filter((overlay) => overlay.hyperframes?.template === "kinetic-title");
  const customAnimations = next.overlays.filter((overlay) => overlay.hyperframes?.template === "custom-code");
  const motionTitleDetails = motionTitles.slice(0, 2).map((overlay) => {
    const text = overlay.text.replace(/\s+/g, " ").trim();
    const startSeconds = (overlay.startFrame / next.frame.fps).toFixed(1);
    const durationSeconds = (overlay.durationInFrames / next.frame.fps).toFixed(1);
    const position = overlay.position ?? { x: 50, y: 50 };
    return `“${text.slice(0, 48)}${text.length > 48 ? "…" : ""}” at ${startSeconds}s for ${durationSeconds}s, center ${position.x}%/${position.y}%`;
  });
  const motionTitleSummary = motionTitleDetails.length
    ? ` HyperFrames titles: ${motionTitleDetails.join("; ")}${motionTitles.length > motionTitleDetails.length ? `; and ${motionTitles.length - motionTitleDetails.length} more` : ""}.`
    : "";
  const customAnimationSummary = customAnimations.length ? ` ${customAnimations.length} custom HyperFrames animation layer${customAnimations.length === 1 ? "" : "s"} are included with source code for review.` : "";
  const fontSummary = next.fonts?.length ? ` ${next.fonts.length} custom font${next.fonts.length === 1 ? "" : "s"} registered.` : "";
  const summary = `Proposed editor changes: ${next.clips.length} timeline clips, ${next.overlays.length} text/element layers, ${next.sections.length} sections, ${next.format} format.${fontSummary}${motionTitleSummary}${customAnimationSummary}`;
  const timestamp = new Date().toISOString();
  if (existing) {
    const { data, error } = await supabase.from("editor_agent_drafts").update({ proposed_document: JSON.parse(JSON.stringify(next)), change_summary: summary, updated_at: timestamp })
      .eq("id", existing.id).eq("user_id", userId).eq("status", "pending").eq("updated_at", existing.updated_at).select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Another Claude edit updated the draft at the same time. Read the pending draft and retry the edit.");
    return { project, document: next, updatedAt: timestamp, draftId: existing.id };
  }
  const { data, error } = await supabase.from("editor_agent_drafts").insert({
    user_id: userId, project_id: project.id, base_updated_at: project.updated_at,
    proposed_document: JSON.parse(JSON.stringify(next)), change_summary: summary, status: "pending",
  }).select("id").single();
  if (error) {
    if (error.code === "23505") throw new Error("A draft was created in another Claude request. Read the pending draft before continuing.");
    throw error;
  }
  return { project, document: next, updatedAt: timestamp, draftId: data.id };
}
