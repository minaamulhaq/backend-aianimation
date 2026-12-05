import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { referencedEditorMediaIds, normalizeEditorDocument } from "@/lib/editor/document";
import { createEditorHyperframesComposition } from "@/lib/hyperframes/editor-composition";
import { hyperframesContentSecurityPolicy } from "@/lib/hyperframes/composition";
import { clipStorage } from "@/lib/clipping/server";
import { studioDatabase } from "@/lib/supabase/admin";
import { getEditorFontDataUrls } from "@/lib/hyperframes/editor-fonts";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid request origin." }, 403);
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to preview this project." }, 401);
  if (Number(request.headers.get("content-length") ?? 0) > 512_000) return reply({ error: "This editor composition is too large to preview." }, 413);
  const { id: projectId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) return reply({ error: "Invalid editor project." }, 400);
  const body = await request.json().catch(() => null) as {
    document?: unknown;
    overlayIds?: unknown;
    includeMedia?: unknown;
    transparentBackground?: unknown;
  } | null;
  if (!body?.document) return reply({ error: "The editor composition is missing." }, 400);
  try {
    const db = await studioDatabase();
    const { data: project, error: projectError } = await db.from("editor_projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return reply({ error: "Editor project not found." }, 404);
    const document = normalizeEditorDocument(body.document);
    if (document.assets.length > 100 || document.clips.length > 500 || document.overlays.length > 500) return reply({ error: "This editor composition has too many timeline items." }, 413);
    const overlayIds = body.overlayIds === undefined ? undefined : body.overlayIds;
    if (overlayIds !== undefined && (!Array.isArray(overlayIds) || overlayIds.length > 500 || overlayIds.some((id) => typeof id !== "string"))) {
      return reply({ error: "Invalid animation layer selection." }, 400);
    }
    const requestedOverlayIds = overlayIds as string[] | undefined;
    if (requestedOverlayIds?.some((id) => !document.overlays.some((overlay) => overlay.id === id))) {
      return reply({ error: "An animation layer does not belong to this project snapshot." }, 400);
    }
    const includeMedia = body.includeMedia !== false;
    const transparentBackground = body.transparentBackground === true;
    const ids = includeMedia ? referencedEditorMediaIds(document) : [];
    const { data: rows, error } = ids.length
      ? await db.from("media").select("id,storage_key").eq("user_id", userId).eq("project_id", projectId).in("id", ids)
      : { data: [], error: null };
    if (error) throw error;
    const keys = new Map((rows ?? []).map((row) => [row.id, row.storage_key]));
    const mediaSources: Record<string, string> = {};
    const { bucket, client } = clipStorage();
    try {
      await Promise.all(ids.map(async (assetId) => {
        const asset = document.assets.find((item) => item.id === assetId);
        const key = keys.get(assetId);
        if (!asset || !key || asset.key !== key || !key.startsWith(`editor/${userId}/${projectId}/${assetId}/`)) throw new Error(`Timeline media ${assetId} is missing or does not belong to this project.`);
        mediaSources[assetId] = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
      }));
    } finally {
      client.destroy();
    }
    const fontSources = await getEditorFontDataUrls({ userId, projectId, document });
    const html = await createEditorHyperframesComposition({ document, mediaSources, fontSources, overlayIds: requestedOverlayIds, includeMedia, transparentBackground });
    const allowedMediaSources = includeMedia ? Object.values(mediaSources) : [];
    const policy = hyperframesContentSecurityPolicy(allowedMediaSources);
    return new NextResponse(html, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `sandbox allow-scripts; ${policy}`,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error("Could not create editor HyperFrames composition:", error);
    return reply({ error: error instanceof Error ? error.message : "Could not prepare this editor composition." }, 422);
  }
}
