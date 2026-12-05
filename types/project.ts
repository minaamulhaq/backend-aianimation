export type MediaKind = "video" | "image" | "audio";

export type TimedTranscriptWord = {
  start: number;
  end: number;
  word: string;
};

/** Media library record plus request-scoped signed URLs. */
export type Media = {
  id: string;
  kind: MediaKind;
  name: string;
  url: string;
  thumbnailUrl: string | null;
  contactSheetUrl: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  sizeBytes: number;
  transcript: TimedTranscriptWord[] | null;
  transcriptStatus: "not_requested" | "queued" | "processing" | "ready" | "failed";
  contactSheetStatus: "not_requested" | "queued" | "processing" | "ready" | "failed";
  createdAt: string;
};
