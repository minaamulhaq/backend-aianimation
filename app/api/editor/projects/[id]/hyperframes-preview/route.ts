import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { createEditorHyperframesPreview, editorHyperframesPreviewSchema } from "@/lib/hyperframes/editor-overlay-preview";
import { studioDatabase } from "@/lib/supabase/admin";

const reply = (message: string, status: number) => new NextResponse(message, {
  status,
  headers: { "Cache-Control": "private, no-store", "Content-Type": "text/plain; charset=utf-8" },
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply("Invalid request origin.", 403);
  const { userId } = await auth();
  if (!userId) return reply("Please sign in to preview this project.", 401);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 128_000) return reply("The motion-graphics preview request is too large.", 413);

  const { id: projectId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    return reply("Invalid editor project.", 400);
  }

  const reader = request.body?.getReader();
  if (!reader) return reply("The HyperFrames preview request is empty.", 400);
  const chunks: Uint8Array[] = [];
  let bodySize = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bodySize += value.byteLength;
    if (bodySize > 128_000) {
      await reader.cancel();
      return reply("The motion-graphics preview request is too large.", 413);
    }
    chunks.push(value);
  }
  const bodyBytes = new Uint8Array(bodySize);
  let bodyOffset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, bodyOffset);
    bodyOffset += chunk.byteLength;
  }
  let rawBody: unknown;
  try { rawBody = JSON.parse(new TextDecoder().decode(bodyBytes)); }
  catch { return reply("The HyperFrames preview request must be valid JSON.", 400); }
  const rawOverlays = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
    ? (rawBody as { overlays?: unknown }).overlays
    : undefined;
  if (Array.isArray(rawOverlays) && rawOverlays.some((overlay) =>
    overlay && typeof overlay === "object" && !Array.isArray(overlay) &&
    (overlay as { template?: unknown }).template !== "kinetic-title")) {
    return reply("Unsupported HyperFrames motion-graphic template. The editor currently supports kinetic-title only.", 422);
  }
  const parsed = editorHyperframesPreviewSchema.safeParse(rawBody);
  if (!parsed.success) return reply(parsed.error.issues[0]?.message || "The HyperFrames preview data is invalid.", 400);

  try {
    const db = await studioDatabase();
    const { data: project, error } = await db.from("editor_projects").select("id")
      .eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!project) return reply("Editor project not found.", 404);
  } catch (error) {
    console.error("Could not verify editor project for HyperFrames preview:", error);
    return reply("Could not verify access to this editor project. Check the Supabase connection and server log.", 503);
  }

  try {
    const html = await createEditorHyperframesPreview(parsed.data);
    return new NextResponse(html, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error("Could not create the editor HyperFrames overlay preview:", error);
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Could not validate the HyperFrames overlay preview:")) return reply(message, 422);
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return reply("The local GSAP preview runtime is missing on this server. Restore project dependencies and restart the app.", 503);
    }
    return reply("Could not prepare the HyperFrames motion-graphics preview.", 503);
  }
}
