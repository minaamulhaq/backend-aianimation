import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { clipStorage } from "@/lib/clipping/server";
import { normalizeEditorDocument } from "@/lib/editor/document";
import { studioDatabase } from "@/lib/supabase/admin";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { "Cache-Control": "private, no-store" },
});

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return reply({ error: "Please sign in to continue." }, 401);

  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return reply({ error: "Editor project not found." }, 404);
  }

  try {
    const db = await studioDatabase();
    const [{ data: project, error }, { data: mediaRows, error: mediaError }] = await Promise.all([
      db.from("editor_projects").select("id,title,updated_at,document").eq("id", id).eq("user_id", userId).maybeSingle(),
      db.from("media").select("id,transcript_status").eq("user_id", userId).eq("project_id", id),
    ]);
    if (error) throw error;
    if (mediaError) throw mediaError;
    if (!project) return reply({ error: "Editor project not found." }, 404);

    const document = normalizeEditorDocument(project.document);
    const statuses = new Map((mediaRows ?? []).map((row) => [row.id, row.transcript_status]));
    const assets = document.assets.length === 0 ? [] : await (async () => {
      const { bucket, client } = clipStorage();
      try {
        return await Promise.all(document.assets.map(async (asset) => ({
          ...asset,
          transcriptStatus: statuses.get(asset.id) ?? "not_requested",
          previewUrl: await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: asset.key }), { expiresIn: 3600 }),
        })));
      } finally {
        client.destroy();
      }
    })();

    return reply({ project: { id: project.id, title: project.title, updated_at: project.updated_at, document }, assets });
  } catch (error) {
    console.error("GET /api/editor/projects/[id]/bootstrap failed:", error);
    return reply({ error: "Editor project could not be loaded." }, 500);
  }
}
