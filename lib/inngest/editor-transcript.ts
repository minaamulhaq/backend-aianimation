import { NonRetriableError } from "inngest";
import { z } from "zod";
import { inngest } from "./client";
import { workerDatabase } from "@/lib/supabase/worker";

const workerResponse = async (path: string, init?: RequestInit) => {
  const base = process.env.PODCAST_WORKER_URL?.replace(/\/+$/, "");
  const token = process.env.PODCAST_WORKER_TOKEN;
  if (!base || !token) throw new NonRetriableError("Whisper worker configuration is incomplete.");
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Whisper worker returned HTTP ${response.status}.`);
  return response.json();
};

const transcriptWords = z.array(z.object({
  start: z.number().finite().nonnegative(),
  end: z.number().finite().positive(),
  word: z.string().trim().min(1).max(200),
}).refine((word) => word.end >= word.start)).max(100_000);

export const transcribeEditorMedia = inngest.createFunction({
  id: "transcribe-editor-media-with-whisper",
  retries: 2,
  concurrency: { limit: 2, key: "event.data.userId" },
  // Each explicit retry gets its own request ID; deduping by mediaId would
  // suppress a retry after a failed transcript for the duration of the window.
  idempotency: "event.data.requestId",
  onFailure: async ({ event }) => {
    const payload = event.data.event?.data as { mediaId?: string; userId?: string } | undefined;
    if (!payload?.mediaId || !payload.userId) return;
    const result = await workerDatabase().from("media").update({
      transcript_status: "failed",
      transcript_error: "Whisper could not transcribe this media. Retry the request.",
      updated_at: new Date().toISOString(),
    }).eq("id", payload.mediaId).eq("user_id", payload.userId);
    if (result.error) throw result.error;
  },
}, { event: "editor/transcript.requested" }, async ({ event, step }) => {
  const { mediaId, projectId, userId, requestId } = event.data as { mediaId: string; projectId: string; userId: string; requestId: string };
  if (!requestId || requestId.length > 100) throw new NonRetriableError("Transcript request identity is invalid.");
  const media = await step.run("load-owned-editor-media", async () => {
    const { data, error } = await workerDatabase().from("media")
      .select("id,user_id,project_id,kind,storage_key,transcript_status")
      .eq("id", mediaId).eq("project_id", projectId).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!data || !["video", "audio"].includes(data.kind)) throw new NonRetriableError("Editor video or audio media was not found.");
    if (!data.storage_key.startsWith(`editor/${userId}/${projectId}/${mediaId}/`)) throw new NonRetriableError("Media storage ownership check failed.");
    if (data.transcript_status === "ready") return { done: true as const, media: data };
    return { done: false as const, media: data };
  });
  if (media.done) return { mediaId, status: "ready", reused: true };

  await step.run("mark-transcription-processing", async () => {
    const { error } = await workerDatabase().from("media").update({ transcript_status: "processing", transcript_error: null, updated_at: new Date().toISOString() })
      .eq("id", mediaId).eq("user_id", userId);
    if (error) throw error;
  });
  const callId = await step.run("submit-whisper-transcription", async () => {
    const result = await workerResponse("/transcriptions", { method: "POST", body: JSON.stringify({ s3_key: media.media.storage_key }) });
    return z.object({ id: z.string().min(1).max(200) }).parse(result).id;
  });

  let words: z.infer<typeof transcriptWords> | null = null;
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const polled = await step.run(`poll-whisper-${attempt}`, async () => workerResponse(`/transcriptions/${encodeURIComponent(callId)}`));
    if (polled.status === "failed") throw new NonRetriableError("Whisper transcription failed in the background worker.");
    if (polled.status === "completed") {
      const result = z.object({ words: transcriptWords, duration_sec: z.number().finite().nonnegative() }).parse(polled.result);
      words = result.words;
      break;
    }
    if (polled.status !== "processing") throw new Error("Whisper worker returned an unknown transcription status.");
    await step.sleep(`wait-whisper-${attempt}`, "30s");
  }
  if (!words) throw new NonRetriableError("Whisper transcription timed out.");
  const storedTranscript = JSON.parse(JSON.stringify(words));
  await step.run("save-whisper-transcript", async () => {
    const { error } = await workerDatabase().from("media").update({
      transcript: storedTranscript,
      transcript_status: "ready",
      transcript_error: null,
      updated_at: new Date().toISOString(),
    }).eq("id", mediaId).eq("project_id", projectId).eq("user_id", userId);
    if (error) throw error;
  });
  return { mediaId, status: "ready", wordCount: words.length };
});
