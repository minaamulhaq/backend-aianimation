export type EditorBrief = { id: string; name: string; summary: string; guidance: string };

export const EDITOR_BRIEFS: EditorBrief[] = [
  {
    id: "hyperframes-motion-graphic",
    name: "HyperFrames motion graphic",
    summary: "A designed, multi-beat HTML/SVG and GSAP overlay that stays readable over footage.",
    guidance: "Use add_hyperframes_animation for bespoke HTML/SVG + CSS + GSAP overlays; use Remotion only when the requested visual is better expressed as procedural Canvas 2D drawing. First inspect the project format, footage, selected time range, and any transcript or user-supplied visual references. Design for the actual canvas aspect ratio and keep essential text inside the central 80% safe area. Compose a finished graphic from 3 or more purposeful visual objects (for example: a panel or shape, a headline, and supporting iconography or a data mark); use named classes and SVG paths/shapes for crisp icons rather than emoji, generic symbols, or a text-only fade. Give the objects a clear hierarchy, strong contrast, balanced spacing, and restrained accent color. Build a finite timeline with a short establishing entrance, at least two distinct staggered motion beats, a readable hold, and a deliberate exit; finish every tween within durationSeconds and avoid making the whole layer move as one flat card. Use the requested position and widthPercent/heightPercent intentionally: e.g. x=50, y=15, widthPercent=100, heightPercent=30 for a full-width top-third panel. Match animation beats to exact transcript timings only when a saved transcript supports them; otherwise use the requested interval and do not invent sync points. After creating the draft, call render_frames on the entrance, a key motion beat, the readable hold, and the exit. If the frames reveal clipping, weak hierarchy, unreadable text, missing artwork, or a static-looking result, revise with update_hyperframes_animation and inspect again before presenting it for review. The MCP draft remains pending until the user applies it.",
  },
  {
    id: "reel-captions-broll",
    name: "Reel captions + b-roll",
    summary: "Speech-synced short captions with relevant b-roll and speaker cutbacks.",
    guidance: "Use only after inspecting the project, source contact sheet, and timed transcript. Group transcript words into phrases of 1–4 words. Keep each phrase in the upper third and emphasize one word with the accent style. Use imported internal media IDs for b-roll, change b-roll about every 3–5 seconds when matching footage exists, prefer clean hard cuts between footage clips; do not claim an unsupported clip-transition operation. If a distinct animated overlay is requested, choose add_remotion_animation for Canvas 2D or add_hyperframes_animation for HTML/SVG and GSAP, and return to the speaker between b-roll passages. Never invent transcript timings or claim visual relevance without inspecting the media. Create a reviewable draft and ask the user to inspect frames before applying.",
  },
  {
    id: "talking-head",
    name: "Talking head",
    summary: "Keep the speaker clear while adding restrained captions, callouts, and sound accents.",
    guidance: "Inspect the source video and transcript first. Keep the speaker visible as the primary visual. Add concise transcript-timed captions with readable contrast and safe margins; use occasional lower thirds or callouts only when the transcript supports them. Put sound accents on separate audio tracks and keep them below speech volume. Avoid covering faces. Propose all timeline changes as a draft and inspect representative rendered frames before asking the user to apply it.",
  },
];

export function findEditorBrief(id: string) {
  return EDITOR_BRIEFS.find((brief) => brief.id === id);
}
