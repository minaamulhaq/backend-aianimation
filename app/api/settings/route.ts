import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@clerk/nextjs/server";
import { studioDatabase } from "@/lib/supabase/admin";
import { clipDatabase } from "@/lib/clipping/server";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { clipStorage } from "@/lib/clipping/server";

const hyperframesBucket = "supabase:hyperframes-videos";
type StoredItem = { id: string; kind: "clip-job" | "motion-export"; category: "video" | "motion"; title: string; createdAt: string; bytes: number | null; detail: string; deletable: boolean };
function outputKeys(value: unknown): { key: string }[] {
  const clips = Array.isArray(value) ? value : value && typeof value === "object" ? (value as { clips?: unknown }).clips : [];
  return Array.isArray(clips) ? clips.filter((item): item is { key: string } => !!item && typeof item === "object" && typeof item.key === "string") : [];
}
async function headSize(client: ReturnType<typeof clipStorage>["client"], bucket: string, key: string): Promise<number | null> {
  try { return (await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))).ContentLength ?? null; }
  catch (error) {
    const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
    if (name === "NotFound" || name === "NoSuchKey") return 0;
    return null;
  }
}
async function storedObjectSize(db: Awaited<ReturnType<typeof studioDatabase>>, key: string): Promise<number | null> {
  const separator = key.lastIndexOf("/");
  const result = await db.storage.from("hyperframes-videos").list(separator < 0 ? "" : key.slice(0, separator), { search: key.slice(separator + 1), limit: 100 });
  if (result.error) return null;
  const size = result.data.find((file) => file.name === key.slice(separator + 1))?.metadata?.size;
  return typeof size === "number" ? size : typeof size === "string" ? Number(size) || null : null;
}

async function getStorage(userId: string) {
  const db = await studioDatabase();
  const clipDb = clipDatabase();
  const storage = clipStorage();
  const [clips, exports] = await Promise.all([
    clipDb.from("clip_jobs").select("id,source_key,source_name,source_size,status,outputs,created_at").eq("owner_id", userId).neq("status", "uploading").order("created_at", { ascending: false }).limit(200),
    db.from("project_video_exports").select("id,project_id,status,output_bucket,output_key,created_at").eq("owner_id", userId).eq("status", "completed").not("output_key", "is", null).order("created_at", { ascending: false }).limit(200),
  ]);
  if (clips.error) throw clips.error;
  if (exports.error) throw exports.error;
  const projectIds = [...new Set((exports.data || []).map((item) => item.project_id))];
  const projects = projectIds.length ? await db.from("projects").select("id,title").eq("user_id", userId).in("id", projectIds) : { data: [], error: null };
  if (projects.error) throw projects.error;
  const titles = new Map((projects.data || []).map((project) => [project.id, project.title]));
  const clipItems: StoredItem[] = await Promise.all((clips.data || []).map(async (job) => {
    const outputs = outputKeys(job.outputs);
    const outputSizes = await Promise.all(outputs.map(({ key }) => headSize(storage.client, storage.bucket, key)));
    const bytes = outputSizes.some((size) => size === null) ? null : (Number(job.source_size) || 0) + outputSizes.reduce<number>((sum, size) => sum + (size || 0), 0);
    return { id: job.id, kind: "clip-job", category: "video", title: job.source_name, createdAt: job.created_at, bytes, deletable: !["queued", "processing"].includes(job.status), detail: ["queued", "processing"].includes(job.status) ? `Processing · ${outputs.length} generated ${outputs.length === 1 ? "clip" : "clips"}` : `Source video · ${outputs.length} generated ${outputs.length === 1 ? "clip" : "clips"}` };
  }));
  const exportItems: StoredItem[] = await Promise.all((exports.data || []).map(async (item) => {
    const bytes = item.output_bucket === hyperframesBucket ? await storedObjectSize(db, item.output_key!) : await headSize(storage.client, item.output_bucket!, item.output_key!);
    return { id: item.id, kind: "motion-export", category: "motion", title: `${titles.get(item.project_id) || "Motion project"}.mp4`, createdAt: item.created_at, bytes, detail: "Motion graphics export", deletable: true };
  }));
  const items = [...clipItems, ...exportItems].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { items, totalBytes: items.every((item) => item.bytes !== null) ? items.reduce((sum, item) => sum + (item.bytes || 0), 0) : null, counts: { videos: clipItems.length, motion: exportItems.length, assets: 0 } };
}

export async function GET(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

  try {
    if (request.nextUrl.searchParams.get("section") === "storage") {
      return NextResponse.json(await getStorage(user.id), { headers: { "Cache-Control": "private, no-store" } });
    }
    const supabase = await studioDatabase();
    const clippingDb = clipDatabase();
    const now = new Date();
    const usageStart = new Date(now);
    usageStart.setUTCDate(usageStart.getUTCDate() - 89);
    usageStart.setUTCHours(0, 0, 0, 0);
    const usageStartIso = usageStart.toISOString();
    const [account, projectCount, usage, grants, clipping, editorExports] = await Promise.all([
      supabase.from("users").select("credit").eq("id", user.id).single(),
      supabase.from("projects").select("id", { count: "exact", head: true }).eq("user_id", user.id),
      supabase.from("credit_transactions").select("id,generation_type,credits,balance_after,created_at,status").eq("user_id", user.id).gte("created_at", usageStartIso).order("created_at", { ascending: false }).limit(500),
      supabase.from("subscription_credit_grants").select("id,plan_slug,credits,balance_after,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(30),
      clippingDb.from("clip_jobs").select("id,source_name,status,credits_charged,created_at").eq("owner_id", user.id).gt("credits_charged", 0).gte("created_at", usageStartIso).order("created_at", { ascending: false }).limit(500),
      supabase.from("editor_export_credit_transactions").select("id,credits,balance_after,created_at,status").eq("user_id", user.id).gte("created_at", usageStartIso).order("created_at", { ascending: false }).limit(500),
    ]);

    const grantsNotMigrated = grants.error?.code === "PGRST205" || grants.error?.code === "42P01";
    if (grantsNotMigrated) console.warn("Subscription credit history is waiting for the billing migration.");
    const exportsNotMigrated = editorExports.error?.code === "PGRST205" || editorExports.error?.code === "42P01";
    if (exportsNotMigrated) console.warn("Editor export credit history is waiting for its migration.");
    const error = account.error || projectCount.error || usage.error || clipping.error || (grantsNotMigrated ? null : grants.error) || (exportsNotMigrated ? null : editorExports.error);
    if (error) {
      console.error("Settings query failed:", error);
      return NextResponse.json({ error: "Could not load account settings." }, { status: 503 });
    }

    const usageByDate = new Map<string, { date: string; motion: number; clipping: number }>();
    for (let offset = 0; offset < 90; offset++) {
      const date = new Date(usageStart);
      date.setUTCDate(date.getUTCDate() + offset);
      const key = date.toISOString().slice(0, 10);
      usageByDate.set(key, { date: key, motion: 0, clipping: 0 });
    }

    const generationActivity = (usage.data || []).map((row) => {
      const refunded = row.status === "refunded";
      const pending = row.status === "reserved";
      const day = usageByDate.get(row.created_at.slice(0, 10));
      if (row.status === "charged" && day) day.motion += row.credits;
      return {
        id: row.id,
        kind: "usage" as const,
        category: "motion" as const,
        direction: refunded ? "credit" as const : pending ? "pending" as const : "debit" as const,
        status: row.status,
        label: refunded ? "Generation credit refund" : pending ? "Generation credit reserved" : row.generation_type === "modification" ? "Video modification" : "Motion graphics generation",
        credits: row.credits,
        balanceAfter: row.balance_after,
        createdAt: row.created_at,
      };
    });
    const clippingActivity = (clipping.data || []).map((row) => {
      const day = usageByDate.get(row.created_at.slice(0, 10));
      if (day) day.clipping += row.credits_charged;
      return {
        id: row.id,
        kind: "clipping" as const,
        category: "clipping" as const,
        direction: "debit" as const,
        status: row.status,
        label: `AI clipping · ${row.source_name}`,
        credits: row.credits_charged,
        balanceAfter: null,
        createdAt: row.created_at,
      };
    });
    const grantActivity = (!grantsNotMigrated ? grants.data || [] : []).map((row) => ({
      id: row.id,
      kind: "subscription" as const,
      category: "other" as const,
      direction: "credit" as const,
      status: "granted",
      label: `${row.plan_slug} plan credits`,
      credits: row.credits,
      balanceAfter: row.balance_after,
      createdAt: row.created_at,
    }));
    const editorExportActivity = (!exportsNotMigrated ? editorExports.data || [] : []).map((row) => ({
      id: row.id,
      kind: "editor-export" as const,
      category: "other" as const,
      direction: row.status === "refunded" ? "credit" as const : row.status === "reserved" ? "pending" as const : "debit" as const,
      status: row.status,
      label: row.status === "refunded" ? "Editor video export refund" : row.status === "reserved" ? "Editor video export reserved" : "Editor video export",
      credits: row.credits,
      balanceAfter: row.balance_after,
      createdAt: row.created_at,
    }));
    const activity = [...generationActivity, ...clippingActivity, ...grantActivity, ...editorExportActivity]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 100);
    const usageByDay = [...usageByDate.values()];
    const totalUsed = usageByDay.reduce((sum, row) => sum + row.motion + row.clipping, 0);
    const motionUsed = usageByDay.reduce((sum, row) => sum + row.motion, 0);
    const clippingUsed = usageByDay.reduce((sum, row) => sum + row.clipping, 0);

    return NextResponse.json({
      credit: account.data.credit,
      projectCount: projectCount.count || 0,
      activity,
      usage: { periodStart: usageStartIso, periodEnd: now.toISOString(), total: totalUsed, motion: motionUsed, clipping: clippingUsed, byDay: usageByDay },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/settings failed:", error);
    return NextResponse.json({ error: "Could not load account settings." }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  try {
    const body = await request.json() as { id?: unknown; kind?: unknown };
    if (typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id) || !["clip-job", "motion-export"].includes(String(body.kind))) return NextResponse.json({ error: "Invalid storage item." }, { status: 400 });
    if (body.kind === "clip-job") {
      const db = clipDatabase();
      const { client, bucket } = clipStorage();
      const found = await db.from("clip_jobs").select("id,source_key,outputs,status").eq("id", body.id).eq("owner_id", user.id).maybeSingle();
      if (found.error) throw found.error;
      if (!found.data) return NextResponse.json({ error: "This video was not found in your storage." }, { status: 404 });
      if (["queued", "processing"].includes(found.data.status)) return NextResponse.json({ error: "This video is still processing. Wait for it to finish before deleting it." }, { status: 409 });
      const keys = [...new Set([found.data.source_key, ...outputKeys(found.data.outputs).map(({ key }) => key)])].filter((key): key is string => typeof key === "string" && !!key);
      // S3 deletion is idempotent, so a retry safely resumes after a partial failure.
      for (const key of keys) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      const removed = await db.from("clip_jobs").delete().eq("id", body.id).eq("owner_id", user.id).select("id").maybeSingle();
      if (removed.error) throw removed.error;
      if (!removed.data) return NextResponse.json({ error: "The files were removed, but the project record could not be updated. Refresh and try again." }, { status: 503 });
      return NextResponse.json({ deleted: true });
    }

    const db = await studioDatabase();
    const found = await db.from("project_video_exports").select("id,output_bucket,output_key").eq("id", body.id).eq("owner_id", user.id).eq("status", "completed").maybeSingle();
    if (found.error) throw found.error;
    if (!found.data?.output_bucket || !found.data.output_key) return NextResponse.json({ error: "This export was not found in your storage." }, { status: 404 });
    if (found.data.output_bucket === hyperframesBucket) {
      const removed = await db.storage.from("hyperframes-videos").remove([found.data.output_key]);
      if (removed.error) throw removed.error;
    } else {
      const { client } = clipStorage();
      await client.send(new DeleteObjectCommand({ Bucket: found.data.output_bucket, Key: found.data.output_key }));
    }
    const removed = await db.from("project_video_exports").delete().eq("id", body.id).eq("owner_id", user.id).select("id").maybeSingle();
    if (removed.error) throw removed.error;
    if (!removed.data) return NextResponse.json({ error: "The file was removed, but its record could not be updated. Refresh the page." }, { status: 503 });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("Could not delete stored media:", error);
    return NextResponse.json({ error: "Could not delete this file. Please retry." }, { status: 503 });
  }
}
