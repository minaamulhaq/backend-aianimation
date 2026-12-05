import "server-only";

import { z } from "zod";
import { embedHyperframesGsap, validateHyperframesHtml } from "@/lib/hyperframes/composition";

const frameSizes = [
  { width: 1920, height: 1080 },
  { width: 1080, height: 1920 },
  { width: 1080, height: 1080 },
] as const;

export const editorHyperframesPreviewSchema = z.object({
  frame: z.object({
    width: z.union([z.literal(1920), z.literal(1080)]),
    height: z.union([z.literal(1080), z.literal(1920)]),
    fps: z.number().int().min(1).max(120),
  }).strict().refine((frame) => frameSizes.some((size) => size.width === frame.width && size.height === frame.height)),
  durationInFrames: z.number().int().positive().max(216_000),
  backgrounds: z.array(z.object({
    elementId: z.enum(["gradient-mesh", "dot-grid", "noise-waves", "solid-colour"]),
    layerOrder: z.number().int().min(0).max(100),
    startFrame: z.number().int().min(0),
    durationInFrames: z.number().int().positive(),
    backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i),
    accentColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  }).strict()).max(20).default([]),
  overlays: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
    template: z.literal("kinetic-title"),
    layerOrder: z.number().int().min(0).max(100),
    text: z.string().trim().min(1).max(1000),
    startFrame: z.number().int().min(0),
    durationInFrames: z.number().int().positive(),
    fontSize: z.number().min(8).max(400),
    fontWeight: z.number().int().min(100).max(900),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    accentColor: z.string().regex(/^#[0-9a-f]{6}$/i),
    align: z.enum(["left", "center", "right"]),
    position: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) }).strict(),
  }).strict()).min(1).max(100),
}).strict().superRefine((project, context) => {
  if (project.durationInFrames > project.frame.fps * 1800) {
    context.addIssue({ code: "custom", message: "HyperFrames preview duration exceeds 30 minutes." });
  }
  project.overlays.forEach((overlay, index) => {
    if (overlay.startFrame + overlay.durationInFrames > project.durationInFrames) {
      context.addIssue({ code: "custom", path: ["overlays", index], message: "Motion graphic extends beyond the preview duration." });
    }
  });
  project.backgrounds.forEach((background, index) => {
    if (background.startFrame + background.durationInFrames > project.durationInFrames) {
      context.addIssue({ code: "custom", path: ["backgrounds", index], message: "Background layer extends beyond the preview duration." });
    }
  });
  const layerIntervals = [
    ...project.overlays.map((overlay, index) => ({ layerOrder: overlay.layerOrder, start: overlay.startFrame, end: overlay.startFrame + overlay.durationInFrames, path: ["overlays", index] })),
    ...project.backgrounds.map((background, index) => ({ layerOrder: background.layerOrder, start: background.startFrame, end: background.startFrame + background.durationInFrames, path: ["backgrounds", index] })),
  ].sort((a, b) => a.layerOrder - b.layerOrder || a.start - b.start);
  const layerEnds = new Map<number, number>();
  for (const interval of layerIntervals) {
    if (interval.start < (layerEnds.get(interval.layerOrder) ?? 0)) {
      context.addIssue({ code: "custom", path: interval.path, message: `Layer ${interval.layerOrder + 1} has overlapping clips.` });
    }
    layerEnds.set(interval.layerOrder, Math.max(layerEnds.get(interval.layerOrder) ?? 0, interval.end));
  }
});

export type EditorHyperframesPreviewInput = z.infer<typeof editorHyperframesPreviewSchema>;

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export async function createEditorHyperframesPreview(input: EditorHyperframesPreviewInput) {
  const durationSeconds = input.durationInFrames / input.frame.fps;
  const clips = input.overlays.map((overlay, index) => {
    const start = overlay.startFrame / input.frame.fps;
    const duration = overlay.durationInFrames / input.frame.fps;
    const titleSize = `${(overlay.fontSize / input.frame.height) * 100}cqh`;
    return `<div class="clip" id="editor-title-${index}" data-editor-overlay="" data-start="${start}" data-duration="${duration}" data-track-index="${overlay.layerOrder}" style="z-index:${overlay.layerOrder + 1};left:${overlay.position.x}%;top:${overlay.position.y}%;text-align:${overlay.align};font-size:${titleSize};font-weight:${overlay.fontWeight}"><span class="title-motion"><span class="title-copy" style="color:${overlay.color}">${escapeHtml(overlay.text)}</span><span class="title-accent" style="background:${overlay.accentColor}"></span></span></div>`;
  }).join("");
  const backgrounds = (input.backgrounds ?? []).map((background, index) => {
    const image = background.elementId === "gradient-mesh" ? `radial-gradient(circle at 25% 35%,${background.accentColor},transparent 55%),linear-gradient(135deg,${background.backgroundColor},#111114)` :
      background.elementId === "dot-grid" ? `radial-gradient(${background.accentColor} 1px,transparent 1px)` :
        background.elementId === "noise-waves" ? `repeating-radial-gradient(ellipse at 50% 120%,transparent 0 12px,${background.accentColor}55 13px 15px,transparent 16px 26px)` : "none";
    const start = background.startFrame / input.frame.fps;
    const end = (background.startFrame + background.durationInFrames) / input.frame.fps;
    return `<div class="clip background-layer" data-editor-background="${index}" data-start="${start}" data-duration="${end - start}" data-track-index="${background.layerOrder}" style="z-index:${background.layerOrder + 1};background-color:${background.backgroundColor};background-image:${image}"></div>`;
  }).join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'"><style>
*{box-sizing:border-box}html,body{position:absolute;inset:0;width:100%;height:100%;margin:0;overflow:hidden;background-color:transparent!important;background-image:none!important}#root{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background-color:transparent!important;background-image:none!important;container-type:size}.background-layer{position:absolute;inset:0;opacity:0;background-size:cover;background-position:center;pointer-events:none}.clip{position:absolute;z-index:1;width:84%;transform:translate(-50%,-50%)}.clip.background-layer{inset:0;width:100%;height:100%;transform:none}.title-motion{display:flex;flex-direction:column;align-items:stretch;will-change:transform,opacity}.title-copy{display:block;max-width:100%;font-family:Arial,Helvetica,sans-serif;line-height:1.02;letter-spacing:-.045em;text-wrap:balance;white-space:pre-wrap;overflow-wrap:anywhere;text-shadow:0 .06em .28em #0009}.title-accent{display:block;width:24%;height:max(3px,.018em);margin-top:.2em;border-radius:999px;transform-origin:left center}
</style></head><body><div id="root" data-composition-id="main" data-width="${input.frame.width}" data-height="${input.frame.height}" data-fps="${input.frame.fps}" data-start="0" data-duration="${durationSeconds}">${backgrounds}${clips}</div><script data-editor-hyperframes-runtime>(()=>{
const root=document.getElementById("root");
const duration=Number(root?.dataset.duration)||0;
const frameDuration=1/(Number(root?.dataset.fps)||30);
const send=(type,time,message)=>parent.postMessage({source:"aivid-editor-hyperframes-preview",type,time,message},"*");
window.addEventListener("error",(event)=>send("error",0,String(event.message||"HyperFrames preview runtime failed").slice(0,300)));
if(!window.gsap||typeof window.gsap.timeline!=="function"){
 send("error",0,"The local GSAP animation runtime did not load.");
 return;
}
const timeline=window.gsap.timeline({paused:true});
timeline.to({progress:0},{progress:1,duration},0);
document.querySelectorAll("[data-editor-background]").forEach((element)=>{
 const start=Number(element.dataset.start)||0;
 const end=start+(Number(element.dataset.duration)||0);
 timeline.set(element,{opacity:1},start);
 timeline.set(element,{opacity:0},end);
});
document.querySelectorAll("[data-editor-overlay]").forEach((element)=>{
 const start=Number(element.dataset.start)||0;
 const clipDuration=Number(element.dataset.duration)||0;
 const motion=element.querySelector(".title-motion");
 const accent=element.querySelector(".title-accent");
 const introDuration=Math.min(.48,clipDuration*.38);
 const accentStart=Math.min(.16,clipDuration*.2);
 const accentDuration=Math.min(.38,clipDuration*.3);
 const exitDuration=Math.min(.24,clipDuration*.22);
 const exitEnd=Math.max(0,clipDuration-frameDuration);
 const exitStart=Math.max(introDuration,exitEnd-exitDuration);
 const actualExitDuration=exitEnd-exitStart;
 if(motion)timeline.fromTo(motion,{autoAlpha:0,y:38,scale:.92,rotation:-1.2},{autoAlpha:1,y:0,scale:1,rotation:0,duration:introDuration,ease:"back.out(1.55)"},start);
 if(accent)timeline.fromTo(accent,{scaleX:0},{scaleX:1,duration:accentDuration,ease:"power2.out"},start+accentStart);
 if(motion&&actualExitDuration>0)timeline.to(motion,{autoAlpha:0,y:-12,duration:actualExitDuration,ease:"power1.in"},start+exitStart);
 if(motion)timeline.set(motion,{autoAlpha:0},start+clipDuration);
});
window.__timelines=window.__timelines||{};
window.__timelines["main"]=timeline;
window.addEventListener("message",(event)=>{
 if(event.source!==parent||event.data?.source!=="aivid-editor-hyperframes-host")return;
 const time=Math.max(0,Math.min(duration,Number(event.data.time)||0));
 if(event.data.type==="play")timeline.play(time);
 else if(event.data.type==="pause")timeline.pause(time);
 else if(event.data.type==="sync"){
  if(timeline.paused())timeline.pause(time);
  else timeline.time(time,false);
 }
});
timeline.pause(0);
send("ready",0);
})();</script></body></html>`;

  const bundledHtml = await embedHyperframesGsap(html);
  const issues = await validateHyperframesHtml(bundledHtml, {
    width: input.frame.width,
    height: input.frame.height,
    durationSeconds,
  });
  if (issues.length) throw new Error(`Could not validate the HyperFrames overlay preview: ${issues.join(" ")}`);
  return bundledHtml;
}
