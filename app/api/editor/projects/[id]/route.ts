import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEditorDocument } from "@/lib/editor/document";
import { studioDatabase } from "@/lib/supabase/admin";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Keep the old extension URL working for already-configured Claude clients.
  if (id === "mcp" || id === "mcp.js") {
    const { handleStudioMcp } = await import("@/lib/agent/mcp-route");
    return handleStudioMcp(request);
  }
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  try {
    const supabase = await studioDatabase();
    const { data, error } = await supabase.from("editor_projects").select("id,title,document,updated_at").eq("id", id).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!data) return reply({ error: "Editor project not found." }, 404);
    return reply({ project: { ...data, document: normalizeEditorDocument(data.document) } });
  } catch (error) {
    console.error("GET /api/editor/projects/[id] failed:", error);
    return reply({ error: "Editor project could not be loaded." }, 500);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id !== "mcp" && id !== "mcp.js") return reply({ error: "Unsupported project action." }, 405);
  const { handleStudioMcp } = await import("@/lib/agent/mcp-route");
  return handleStudioMcp(request);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "mcp" || id === "mcp.js") {
    const { handleStudioMcp } = await import("@/lib/agent/mcp-route");
    return handleStudioMcp(request);
  }
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  try {
    const supabase = await studioDatabase();
    const { data, error } = await (supabase as unknown as SupabaseClient).from("editor_agent_api_keys").update({ revoked_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", userId).is("revoked_at", null).select("id").maybeSingle();
    if (error) throw error;
    if (!data) return reply({ error: "Active Claude key not found." }, 404);
    return reply({ revoked: true });
  } catch (error) {
    console.error("DELETE /api/editor/projects/[id] key revoke failed:", error);
    return reply({ error: "Claude key could not be revoked." }, 500);
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Invalid project update." }, 400);
  const title = typeof body.title === "string" ? body.title.trim() : undefined;
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : "";
  if (title !== undefined && (!title || title.length > 120)) return reply({ error: "Project names must be between 1 and 120 characters." }, 400);
  if (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt))) return reply({ error: "The project version is missing. Reload the project before saving." }, 400);
  if (body.document === undefined && title === undefined) return reply({ error: "There are no project changes to save." }, 400);

  try {
    const supabase = await studioDatabase();
    const { data: project, error: lookupError } = await supabase.from("editor_projects").select("id,updated_at").eq("id", id).eq("user_id", userId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!project) return reply({ error: "Editor project not found." }, 404);
    if (project.updated_at !== expectedUpdatedAt) {
      return reply({ error: "This project was changed in another session. Your unsaved edits are still open here; download a recovery draft before reloading." }, 409);
    }
    const document = body.document === undefined ? undefined : normalizeEditorDocument(body.document);
    if (document && document.assets.some((asset) => !asset.key.startsWith(`editor/${userId}/${id}/`))) {
      return reply({ error: "This project contains an invalid media reference." }, 400);
    }
    // updated_at is used as an optimistic concurrency token. Advance it by at
    // least 1 ms so two quick edits can never reuse the same token.
    const nextUpdatedAt = new Date(Math.max(Date.now(), Date.parse(project.updated_at) + 1)).toISOString();
    const update = {
      updated_at: nextUpdatedAt,
      ...(title !== undefined ? { title } : {}),
      ...(document !== undefined ? { document: JSON.parse(JSON.stringify(document)) } : {}),
    };
    const { data: saved, error } = await supabase.from("editor_projects").update(update)
      .eq("id", id).eq("user_id", userId).eq("updated_at", expectedUpdatedAt)
      .select("updated_at").maybeSingle();
    if (error) throw error;
    if (!saved) return reply({ error: "This project changed while saving. Your local edits are still open; download a recovery draft before reloading." }, 409);
    return reply({ saved: true, updatedAt: saved.updated_at });
  } catch (error) {
    console.error("PATCH /api/editor/projects/[id] failed:", error);
    return reply({ error: "Project changes could not be saved." }, 500);
  }
}
