import { NextRequest, NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { studioDatabase } from "@/lib/supabase/admin";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { "Cache-Control": "private, no-store" },
});

const editorFormats = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
} as const;

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);

  try {
    const supabase = await studioDatabase();
    if (request.nextUrl.searchParams.get("resource") === "mcp-keys") {
      const { data: keys, error: keysError } = await (supabase as unknown as SupabaseClient).from("editor_agent_api_keys").select("id,name,token_prefix,created_at,expires_at,last_used_at,revoked_at")
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(10);
      if (keysError) throw keysError;
      return reply({ keys: keys ?? [] });
    }
    const { data, error } = await supabase
      .from("editor_projects")
      .select("id,title,created_at,updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(100);

    if (error) throw error;
    return reply({ projects: data || [] });
  } catch (error) {
    console.error("GET /api/editor/projects failed:", error);
    const databaseError = error as { code?: string };
    return reply({ error: databaseError.code === "PGRST205" || databaseError.code === "42P01"
      ? "Studio MCP tables are not installed in Supabase yet. Apply the pending editor MCP migrations, then refresh this page."
      : "Editor projects could not be loaded." }, 500);
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return reply({ error: "Invalid project details." }, 400);
  }
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);

  if (body.action === "createMcpKey") {
    const name = typeof body.name === "string" ? body.name.trim() : "Claude Code";
    const expiresInDays = body.expiresInDays;
    if (!name || name.length > 40 || !(expiresInDays === 7 || expiresInDays === 30 || expiresInDays === null)) {
      return reply({ error: "Enter a key name and choose 7 days, 30 days, or no expiry." }, 400);
    }
    try {
      const user = await currentUser();
      if (!user) return reply({ error: "Please sign in to continue." }, 401);
      const supabase = await studioDatabase();
      const email = user.emailAddresses[0]?.emailAddress ?? "";
      const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Creator";
      const { error: userError } = await supabase.from("users").upsert({ id: user.id, email, full_name: fullName }, { onConflict: "id", ignoreDuplicates: true });
      if (userError) throw userError;
      const { createMcpToken } = await import("@/lib/agent/mcp");
      const generated = createMcpToken();
      const expiresAt = typeof expiresInDays === "number" ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString() : null;
      const { data: keyInfo, error } = await (supabase as unknown as SupabaseClient).from("editor_agent_api_keys").insert({ user_id: user.id, name, token_prefix: generated.prefix, token_hash: generated.hash, expires_at: expiresAt })
        .select("id,name,token_prefix,created_at,expires_at,last_used_at,revoked_at").single();
      if (error) throw error;
      return reply({ key: generated.token, keyInfo }, 201);
    } catch (error) {
      console.error("POST /api/editor/projects createMcpKey failed:", error);
      const databaseError = error as { code?: string };
      return reply({ error: databaseError.code === "PGRST205" || databaseError.code === "42P01"
        ? "Studio MCP tables are not installed in Supabase yet. Apply the pending editor MCP migrations, then refresh this page."
        : "The Claude key could not be created. Please try again." }, 500);
    }
  }
  if (body.action === "setEditorSelection") {
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    const selectedClipId = typeof body.selectedClipId === "string" ? body.selectedClipId : null;
    const selectedOverlayId = typeof body.selectedOverlayId === "string" ? body.selectedOverlayId : null;
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) return reply({ error: "Invalid editor project." }, 400);
    try {
      const supabase = await studioDatabase();
      const { data: project, error: projectError } = await supabase.from("editor_projects").select("document").eq("id", projectId).eq("user_id", userId).maybeSingle();
      if (projectError) throw projectError;
      if (!project) return reply({ error: "Editor project not found." }, 404);
      const document = project.document as { clips?: { id: string }[]; overlays?: { id: string }[] };
      if (selectedClipId && !document.clips?.some((item) => item.id === selectedClipId)) return reply({ error: "Selected clip does not belong to this project." }, 400);
      if (selectedOverlayId && !document.overlays?.some((item) => item.id === selectedOverlayId)) return reply({ error: "Selected overlay does not belong to this project." }, 400);
      const { error } = await (supabase as unknown as SupabaseClient).from("editor_agent_sessions").upsert({ user_id: userId, project_id: projectId, selected_clip_id: selectedClipId, selected_overlay_id: selectedOverlayId, updated_at: new Date().toISOString() });
      if (error) throw error;
      return reply({ saved: true });
    } catch (error) {
      console.error("POST /api/editor/projects setEditorSelection failed:", error);
      return reply({ error: "Editor selection could not be synced." }, 500);
    }
  }
  const title = typeof body.title === "string" ? body.title.trim() : "Untitled Editor Project";
  if (!title || title.length > 120) {
    return reply({ error: "Project names must be between 1 and 120 characters." }, 400);
  }
  const format = typeof body.format === "string" ? body.format : "16:9";
  if (!Object.hasOwn(editorFormats, format)) return reply({ error: "Choose a supported project format." }, 400);
  const dimensions = editorFormats[format as keyof typeof editorFormats];

  try {
    const user = await currentUser();
    if (!user) return reply({ error: "Please sign in to continue." }, 401);
    const supabase = await studioDatabase();
    const email = user.emailAddresses[0]?.emailAddress || "";
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Creator";
    const { error: userError } = await supabase
      .from("users")
      .upsert({ id: user.id, email, full_name: fullName }, { onConflict: "id", ignoreDuplicates: true });
    if (userError) throw userError;

    const { data, error } = await supabase
      .from("editor_projects")
      .insert({
        user_id: user.id,
        title,
        document: {
          version: 1,
          format,
          frame: { ...dimensions, fps: 30 },
          tracks: [],
          assets: [],
          clips: [],
        },
      })
      .select("id,title,created_at,updated_at")
      .single();

    if (error) throw error;
    return reply({ project: data }, 201);
  } catch (error) {
    console.error("POST /api/editor/projects failed:", error);
    return reply({ error: "The editor project could not be created. Please try again." }, 500);
  }
}
