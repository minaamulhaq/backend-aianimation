import { NonRetriableError } from "inngest";
import { z } from "zod";
import type { CaptionStyle, ClipDurationRange, ClipRatio } from "./options";

async function request(path: string, body?: object) {
  const base = process.env.PODCAST_WORKER_URL?.replace(/\/+$/, "");
  const token = process.env.PODCAST_WORKER_TOKEN;
  if (!base || !token) throw new NonRetriableError("Podcast worker configuration is incomplete.");
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Podcast worker returned HTTP ${response.status}`);
  return response.json();
}

export async function submitPodcast(source: string, options: {
  count: number;
  ratio: ClipRatio;
  durationRange: ClipDurationRange;
  captionStyle: CaptionStyle;
  instructions: string | null;
}) {
  return z.object({ id: z.string().min(1) }).parse(await request("/jobs", {
    s3_key: source,
    count: options.count,
    ratio: options.ratio,
    duration_range: options.durationRange,
    caption_style: options.captionStyle,
    instructions: options.instructions ?? "",
  })).id;
}

export async function pollPodcast(id: string, source: string) {
  const result = await request("/jobs/" + encodeURIComponent(id));
  if (result.status === "processing") return null;
  if (result.status !== "completed") throw new NonRetriableError("Podcast processing failed. Check the Modal run log.");
  const prefix = source.slice(0, source.lastIndexOf("/") + 1);
  const clipKey = z.string().refine(key => key.startsWith(prefix) && /^clip_\d+\.mp4$/.test(key.slice(prefix.length)));
  const legacyClips = z.array(z.object({ key: clipKey, title: z.string(), duration: z.number().positive() })).min(1).max(10);
  if (Array.isArray(result.outputs)) {
    // Modal may still be running a previous deployment that returns only clips.
    // Preserve those completed jobs while newer deployments add transcript data.
    return {
      clips: legacyClips.parse(result.outputs).map((clip) => ({
        ...clip, start: 0, end: clip.duration, confidence: "Medium" as const,
      })),
      transcript: [],
      insights: { summary: "", key_topics: [] as string[] },
      source_duration: 0,
    };
  }
  return z.object({
    clips: z.array(z.object({
      key: clipKey, title: z.string(), duration: z.number().positive(), start: z.number().nonnegative(), end: z.number().positive(),
      confidence: z.enum(["High", "Medium", "Low"]),
    })).min(1).max(10),
    transcript: z.array(z.object({ start: z.number().nonnegative(), end: z.number().positive(), text: z.string() })),
    insights: z.object({ summary: z.string(), key_topics: z.array(z.string()) }),
    source_duration: z.number().nonnegative(),
  }).parse(result.outputs);
}
