import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEditorDocument } from "@/lib/editor/document";
import { studioDatabase } from "@/lib/supabase/admin";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id: projectId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return reply({ error: "Invalid editor project." }, 400);
  try {
    const supabase = await studioDatabase() as unknown as SupabaseClient;
    const { data: project, error: projectError } = await supabase.from("editor_projects").select("id,title,updated_at").eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return reply({ error: "Editor project not found." }, 404);
    const { data: draft, error } = await supabase.from("editor_agent_drafts").select("id,base_updated_at,proposed_document,change_summary,status,created_at,updated_at")
      .eq("project_id", projectId).eq("user_id", userId).eq("status", "pending").maybeSingle();
    if (error) throw error;
    return reply({ draft: draft ? { ...draft, summary: draft.change_summary, projectId, projectTitle: project.title, currentUpdatedAt: project.updated_at, hasConflict: draft.base_updated_at !== project.updated_at, proposedDocument: normalizeEditorDocument(draft.proposed_document) } : null });
  } catch (error) {
    const databaseError = error as { code?: string };
    if (databaseError.code === "PGRST205" || databaseError.code === "42P01") {
      return reply({ error: "The editor agent draft table is missing from Supabase. Apply the Studio MCP migrations, then refresh this page." }, 503);
    }
    console.error("GET editor agent draft failed:", error);
    return reply({ error: "The pending editor draft could not be loaded. Confirm the Studio MCP migrations are applied." }, 500);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id: projectId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return reply({ error: "Invalid editor project." }, 400);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.draftId !== "string" || !["apply", "discard"].includes(body.action)) return reply({ error: "Choose whether to apply or discard the pending draft." }, 400);
  try {
    const supabase = await studioDatabase() as unknown as SupabaseClient;
    const { data: draft, error: draftError } = await supabase.from("editor_agent_drafts").select("id,base_updated_at,proposed_document,status")
      .eq("id", body.draftId).eq("project_id", projectId).eq("user_id", userId).eq("status", "pending").maybeSingle();
    if (draftError) throw draftError;
    if (!draft) return reply({ error: "This pending draft no longer exists. Refresh the editor." }, 404);
    if (body.action === "discard") {
      const { data, error } = await supabase.from("editor_agent_drafts").update({ status: "discarded", updated_at: new Date().toISOString() })
        .eq("id", draft.id).eq("user_id", userId).eq("status", "pending").select("id").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "The draft changed before it could be discarded. Refresh and try again." }, 409);
      return reply({ discarded: true });
    }
    const proposedDocument = normalizeEditorDocument(draft.proposed_document);
    if (proposedDocument.assets.some((asset) => !asset.key.startsWith(`editor/${userId}/${projectId}/`))) {
      return reply({ error: "This draft references media outside your editor project and cannot be applied." }, 400);
    }
    const { data, error } = await supabase.rpc("apply_editor_agent_draft", {
      p_draft_id: draft.id, p_user_id: userId, p_project_id: projectId,
      p_base_updated_at: draft.base_updated_at, p_proposed_document: proposedDocument,
    });
    if (error) throw error;
    if (data !== true) return reply({ error: "The project changed after Claude prepared this draft. Discard it and ask Claude to prepare a fresh draft." }, 409);
    return reply({ applied: true });
  } catch (error) {
    console.error("POST editor agent draft action failed:", error);
    const databaseError = error as { code?: string };
    if (["PGRST205", "42P01", "PGRST202", "42883"].includes(databaseError.code ?? "")) return reply({ error: "The editor agent draft migration is not installed in Supabase yet. Apply the pending migrations and try again." }, 503);
    return reply({ error: "The draft could not be updated. Please try again." }, 500);
  }
}
