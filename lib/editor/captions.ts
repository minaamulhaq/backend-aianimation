export type TimedCaption = { startMs: number; endMs: number; text: string };

function parseTimestamp(value: string): number | null {
  const match = value.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{3})$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

export function parseTimedCaptions(input: string): TimedCaption[] {
  const normalized = input.replace(/^\uFEFF?WEBVTT[^\n]*\n/i, "").replace(/\r/g, "").trim();
  const entries: TimedCaption[] = [];
  for (const block of normalized.split(/\n\s*\n/)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endRaw] = lines[timingIndex]!.split("-->").map((part) => part.trim().split(/\s+/)[0] ?? "");
    const startMs = parseTimestamp(startRaw ?? "");
    const endMs = parseTimestamp(endRaw ?? "");
    const text = lines.slice(timingIndex + 1).join(" ").replace(/<[^>]*>/g, "").trim();
    if (startMs === null || endMs === null || endMs <= startMs || !text) continue;
    entries.push({ startMs, endMs, text });
  }
  return entries.sort((a, b) => a.startMs - b.startMs);
}
