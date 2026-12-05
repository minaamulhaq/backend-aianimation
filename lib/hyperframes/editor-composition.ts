import "server-only";

import type { EditorAsset, EditorDocument, EditorOverlay } from "@/lib/editor/document";
import { editorAssetKind, editorFontSizeScale, editorFrameToSeconds, getEditorChromaFilterSvg, getEditorClipColorFilter, getEditorClipGreenScreen, getEditorClipPresentation, getEditorDurationInFrames, getEditorOverlayOrder } from "@/lib/editor/document";
import { embedHyperframesGsap, validateHyperframesHtml } from "@/lib/hyperframes/composition";
import { namespaceHyperframesMarkup, scopeHyperframesCss, validateHyperframesAnimation } from "@/lib/hyperframes/custom-animation";

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const safeColor = (value: string, fallback: string) => /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const editorOverlayCompositionId = (id: string, order: number) => `editor-overlay-${order}-${id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "layer"}`;

function overlayMarkup(overlay: EditorOverlay, fps: number, frameWidth: number, trackOrder: number) {
  const start = editorFrameToSeconds(overlay.startFrame, fps);
  const duration = editorFrameToSeconds(overlay.durationInFrames, fps);
  const compositionId = editorOverlayCompositionId(overlay.id, trackOrder);
  const position = overlay.position ?? { x: 50, y: overlay.placement === "top-left" ? 12 : overlay.placement === "bottom" || overlay.placement === "lower-third" ? 82 : 50 };
  const textColor = safeColor(overlay.color, "#ffffff");
  const accent = safeColor(overlay.accentColor, "#ccff00");
  const background = safeColor(overlay.backgroundColor, "#111114");
  const fontFamily = /^[\w\s,'"-]{1,100}$/.test(overlay.fontFamily) ? overlay.fontFamily : "Arial, sans-serif";
  const fontSize = Math.max(0.00045, editorFontSizeScale(overlay.fontSize)) * frameWidth;
  const base = `position:absolute;left:${position.x}%;top:${position.y}%;transform:translate(-50%,-50%);max-width:90%;font-family:${fontFamily};font-size:${fontSize}px;font-weight:${overlay.fontWeight};line-height:1.05;text-align:${overlay.align};color:${textColor};z-index:${trackOrder + 1};white-space:pre-wrap;overflow-wrap:anywhere;text-shadow:0 2px 12px #000a`;
  const isBackground = ["gradient-mesh", "dot-grid", "noise-waves", "solid-colour"].includes(overlay.elementId);
  if (isBackground) {
    const image = overlay.elementId === "gradient-mesh" ? `radial-gradient(circle at 25% 35%,${accent},transparent 55%),linear-gradient(135deg,${background},#111114)` :
      overlay.elementId === "dot-grid" ? `radial-gradient(${accent} 1px,transparent 1px)` :
        overlay.elementId === "noise-waves" ? `repeating-radial-gradient(ellipse at 50% 120%,transparent 0 12px,${accent}55 13px 15px,transparent 16px 26px)` : "none";
    return `<div id="editor-overlay-${escapeHtml(overlay.id)}" data-composition-id="${escapeHtml(compositionId)}" class="clip editor-background" data-editor-overlay="${escapeHtml(overlay.id)}" data-start="${start}" data-duration="${duration}" data-track-index="${trackOrder}" style="position:absolute;inset:0;background-color:${background};background-image:${image};background-size:cover;z-index:${trackOrder + 1}"></div>`;
  }
  const timedCaptions = overlay.kind === "caption" && overlay.captions.length
    ? `<span class="caption-copy editor-motion" data-cues="${escapeHtml(JSON.stringify(overlay.captions.map((cue) => ({ start: start + cue.startMs / 1000, end: start + cue.endMs / 1000, text: cue.text }))))}">${escapeHtml(overlay.captions[0]?.text ?? overlay.text)}</span>`
    : `<span class="editor-motion">${escapeHtml(overlay.text)}</span>`;
  const isGraphic = overlay.kind === "element";
  const isKineticTitle = overlay.hyperframes?.template === "kinetic-title";
  const motionContent = isKineticTitle
    ? `<span class="editor-motion editor-title-motion"><span class="editor-title-copy">${escapeHtml(overlay.text)}</span><span class="editor-title-accent"></span></span>`
    : timedCaptions;
  const graphicStyle = isGraphic ? `background:${background};padding:.42em .68em;border-left:.12em solid ${accent};border-radius:.16em` : "";
  const motion = isKineticTitle ? " is-kinetic-title" : "";
  return `<div id="editor-overlay-${escapeHtml(overlay.id)}" data-composition-id="${escapeHtml(compositionId)}" class="clip editor-overlay${motion}" data-editor-overlay="${escapeHtml(overlay.id)}" data-start="${start}" data-duration="${duration}" data-track-index="${trackOrder}" style="${base};${graphicStyle};--editor-accent:${accent}">${motionContent}</div>`;
}

function customAnimationMarkup(overlay: EditorOverlay, fps: number, trackOrder: number) {
  const compositionId = editorOverlayCompositionId(overlay.id, trackOrder);
  const source = overlay.hyperframes;
  if (!source || source.template !== "custom-code") return { overlayId: overlay.id, compositionId, markup: "", css: "", script: "" };
  const start = editorFrameToSeconds(overlay.startFrame, fps);
  const duration = editorFrameToSeconds(overlay.durationInFrames, fps);
  const animationSource = validateHyperframesAnimation({ ...source, namespace: overlay.id, durationSeconds: duration });
  const position = overlay.position ?? { x: 50, y: 50 };
  const scopeClass = `hf-custom-${trackOrder}-${overlay.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "layer"}`;
  const css = [`.${scopeClass}>svg{display:block;width:100%;height:100%;}`, scopeHyperframesCss(source.css, scopeClass, overlay.id)].filter(Boolean).join("\n");
  const scopedMarkup = namespaceHyperframesMarkup(source.markup, overlay.id);
  const isSvgRoot = /^\s*<svg\b/i.test(scopedMarkup);
  const content = isSvgRoot
    ? scopedMarkup.replace(/<svg\b([^>]*)>/i, (_openingTag, attributes: string) => {
      const sizing = `${/\bwidth\s*=/.test(attributes) ? "" : ' width="100%"'}${/\bheight\s*=/.test(attributes) ? "" : ' height="100%"'}`;
      return `<svg${sizing}${attributes}>`;
    })
    : `<foreignObject x="0" y="0" width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;position:relative;overflow:hidden">${scopedMarkup}</div></foreignObject>`;
  const markup = `<svg id="${escapeHtml(overlay.id)}" data-composition-id="${escapeHtml(compositionId)}" class="clip hf-custom-layer ${scopeClass}" data-hf-custom="${escapeHtml(overlay.id)}" data-start="${start}" data-duration="${duration}" data-track-index="${trackOrder}" viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;left:${position.x}%;top:${position.y}%;width:${source.widthPercent}%;height:${source.heightPercent}%;transform:translate(-50%,-50%);z-index:${trackOrder + 1};overflow:hidden;isolation:isolate">${content}</svg>`;
  const animation = animationSource.replace(/<\/script/gi, "<\\/script");
  const script = `{const root=document.getElementById(${JSON.stringify(overlay.id)});const gsap=window.gsap;const tl=gsap.timeline({paused:true});
${animation}
;const span=${duration};const actual=tl.duration();if(actual>span&&actual>0)tl.timeScale(actual/span);window.__timelines[${JSON.stringify(compositionId)}]=tl;}`;
  return { overlayId: overlay.id, compositionId, markup, css: css ? `<style data-hf-custom-style="${escapeHtml(overlay.id)}">${css}</style>` : "", script };
}

export async function createEditorHyperframesComposition({
  document,
  mediaSources,
  fontSources = {},
  overlayIds,
  includeMedia = true,
  transparentBackground = false,
}: {
  document: EditorDocument;
  mediaSources: Record<string, string>;
  fontSources?: Record<string, string>;
  overlayIds?: string[];
  includeMedia?: boolean;
  transparentBackground?: boolean;
}) {
  const fps = document.frame.fps;
  const durationInFrames = getEditorDurationInFrames(document);
  const duration = editorFrameToSeconds(durationInFrames, fps);
  const trackOrder = new Map(document.tracks.map((track, index) => [track.id, index]));
  const selectedOverlays = getEditorOverlayOrder(document.overlays)
    .filter((overlay) => !overlayIds || overlayIds.includes(overlay.id));
  const media = includeMedia ? document.clips.flatMap((clip, clipIndex) => {
    const asset = document.assets.find((item) => item.id === clip.assetId);
    const src = mediaSources[clip.assetId];
    if (!asset || !src) throw new Error(`Timeline media ${clip.assetId} is missing.`);
    const start = editorFrameToSeconds(clip.startFrame, fps);
    const length = editorFrameToSeconds(clip.durationInFrames, fps);
    const lane = trackOrder.get(clip.trackId) ?? 0;
    const mediaLane = clipIndex * 2;
    const volume = Math.max(0, Math.min(2, clip.volume ?? 1));
    if (editorAssetKind(asset) === "audio") {
      return [`<audio id="audio-${escapeHtml(clip.id)}" src="${escapeHtml(src)}" data-start="${start}" data-duration="${length}" data-media-start="${editorFrameToSeconds(clip.trimStartFrame, fps)}" data-playback-rate="${clip.playbackRate ?? 1}" data-track-index="${mediaLane}" data-volume="${volume}"></audio>`];
    }
    const { transform, fit, radius } = getEditorClipPresentation(clip);
    const greenScreen = getEditorClipGreenScreen(clip);
    const backgroundAsset = greenScreen.enabled && greenScreen.backgroundAssetId ? document.assets.find((item) => item.id === greenScreen.backgroundAssetId) : undefined;
    const backgroundSrc = backgroundAsset ? mediaSources[backgroundAsset.id] : undefined;
    if (backgroundAsset && !backgroundSrc) throw new Error(`Green-screen background media ${backgroundAsset.id} is missing.`);
    const backgroundMarkup = greenScreen.enabled
      ? backgroundAsset && backgroundSrc
        ? editorAssetKind(backgroundAsset) === "image"
          ? `<img id="background-${escapeHtml(clip.id)}" class="clip editor-media-background" src="${escapeHtml(backgroundSrc)}" alt="" data-start="${start}" data-duration="${length}" data-track-index="${mediaLane}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${greenScreen.backgroundPosition.x}% ${greenScreen.backgroundPosition.y}%;z-index:${lane + 0.5}">`
          : `<video id="background-${escapeHtml(clip.id)}" class="clip editor-media-background" src="${escapeHtml(backgroundSrc)}" muted playsinline preload="auto" data-start="${start}" data-duration="${length}" data-media-start="0" data-track-index="${mediaLane}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${greenScreen.backgroundPosition.x}% ${greenScreen.backgroundPosition.y}%;z-index:${lane + 0.5}"></video>`
        : `<div id="background-${escapeHtml(clip.id)}" class="clip editor-media-background" data-start="${start}" data-duration="${length}" data-track-index="${mediaLane}" style="position:absolute;inset:0;background:${greenScreen.backgroundColor};z-index:${lane + 0.5}"></div>`
      : "";
    const style = `position:absolute;left:${transform.x}%;top:${transform.y}%;width:${transform.width}%;height:${transform.height}%;object-fit:${fit};object-position:center;opacity:${transform.opacity};filter:${getEditorClipColorFilter(clip)};transform:scale(${transform.scale}) rotate(${transform.rotation}deg);transform-origin:center;border-radius:${radius}px;overflow:hidden;z-index:${lane + 1}`;
    const type = editorAssetKind(asset);
    const foregroundMarkup = type === "image"
      ? `<img id="media-${escapeHtml(clip.id)}" class="clip editor-media" src="${escapeHtml(src)}" alt="" data-start="${start}" data-duration="${length}" data-track-index="${mediaLane + (backgroundMarkup ? 1 : 0)}" style="${style}">`
      : `<video id="media-${escapeHtml(clip.id)}" class="clip editor-media" src="${escapeHtml(src)}" playsinline preload="auto" data-has-audio="true" data-start="${start}" data-duration="${length}" data-media-start="${editorFrameToSeconds(clip.trimStartFrame, fps)}" data-playback-rate="${clip.playbackRate ?? 1}" data-track-index="${mediaLane + (backgroundMarkup ? 1 : 0)}" data-volume="${volume}" style="${style}"></video>`;
    return [backgroundMarkup, foregroundMarkup];
  }).join("") : "";
  const customAnimations = selectedOverlays.map((overlay, index) => customAnimationMarkup(overlay, fps, index));
  const customAnimationsById = new Map(customAnimations.map((item) => [item.overlayId, item]));
  const fontFaces = (document.fonts ?? []).map((font) => {
    const source = fontSources[font.id];
    if (!source?.startsWith(`data:${font.contentType};base64,`)) throw new Error(`Custom font ${font.family} is not available to the HyperFrames renderer.`);
    const format = font.contentType === "font/woff2" ? "woff2" : font.contentType === "font/woff" ? "woff" : font.contentType === "font/otf" ? "opentype" : "truetype";
    return `@font-face{font-family:"${font.family}";src:url("${source}") format("${format}");font-style:${font.style};font-weight:${font.weight};font-display:block}`;
  }).join("");
  const overlays = selectedOverlays
    .map((overlay, index) => overlay.hyperframes?.template === "custom-code"
      ? customAnimationsById.get(overlay.id)?.markup ?? ""
      : overlayMarkup(overlay, fps, document.frame.width, index))
    .join("");
  const chromaFilters = includeMedia ? document.clips.filter((clip) => clip.greenScreen?.enabled).map(getEditorChromaFilterSvg).join("") : "";
  const clockClip = media || overlays ? "" : `<div id="editor-clock" class="clip editor-clock" data-start="0" data-duration="${duration}" data-track-index="0" aria-hidden="true" style="visibility:hidden;pointer-events:none"></div>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fontFaces}</style>${customAnimations.map((item) => item.css).join("")}<style>
*{box-sizing:border-box}html,body,#root{position:absolute;inset:0;width:100%;height:100%;margin:0;overflow:hidden;background:${transparentBackground ? "transparent" : "#08090c"}}#root{container-type:size}.clip{position:absolute;visibility:hidden;will-change:opacity}.editor-media{object-position:center}.editor-background{pointer-events:none}.editor-overlay{padding:.12em .2em}.editor-motion{display:inline-block;will-change:transform,opacity}.editor-title-motion{display:inline-flex;flex-direction:column;align-items:center;gap:.2em}.editor-title-copy{display:block;font-family:inherit}.editor-title-accent{display:block;width:42%;height:.045em;min-height:3px;border-radius:999px;background:var(--editor-accent);transform-origin:left center}.editor-overlay.is-kinetic-title{letter-spacing:-.045em;text-shadow:0 .06em .28em #0009}.caption-copy{display:inline-block;padding:.18em .42em;border-radius:.16em;background:#09090be6}.editor-background[data-editor-overlay]{background-position:center}
</style></head><body>${chromaFilters ? `<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>${chromaFilters}</defs></svg>` : ""}<div id="root" data-composition-id="main" data-width="${document.frame.width}" data-height="${document.frame.height}" data-fps="${fps}" data-start="0" data-duration="${duration}">${media}${overlays}${clockClip}</div><script>(()=>{
const root=document.getElementById("root"), fps=Number(root.dataset.fps)||30, duration=Number(root.dataset.duration)||0;
window.__timelines=window.__timelines||{};const timeline=gsap.timeline({paused:true}); timeline.to({t:0},{t:duration,duration,ease:"none"},0);
${customAnimations.map((item) => item.script).join("\n")}
const spans=${JSON.stringify(Object.fromEntries(selectedOverlays.map((overlay) => [overlay.id, editorFrameToSeconds(overlay.durationInFrames, fps)])))};
for(const el of [...root.children].filter(node=>node.dataset.compositionId)){const id=el.dataset.compositionId,key=el.dataset.editorOverlay||el.dataset.hfCustom,span=Number(spans[key])||0;const local=window.__timelines[id]||gsap.timeline({paused:true});const clock={t:0};local.to(clock,{t:1,duration:span,ease:"none"},0);if(!el.classList.contains("hf-custom-layer")){const motion=el.querySelector(".editor-motion");if(el.classList.contains("editor-background")){local.fromTo(el,{opacity:0},{opacity:1,duration:Math.min(.32,span*.2),ease:"power1.out"},0)}else if(motion){if(el.classList.contains("is-kinetic-title")){const intro=Math.min(.5,span*.28);local.fromTo(motion,{opacity:0,y:38,scale:.92,rotation:-1.2},{opacity:1,y:0,scale:1,rotation:0,duration:intro,ease:"back.out(1.55)"},0);const accent=el.querySelector(".editor-title-accent");if(accent)local.fromTo(accent,{scaleX:0},{scaleX:1,duration:Math.min(.4,span*.26),ease:"power2.out"},Math.min(.15,span*.1))}else local.fromTo(motion,{opacity:0,y:18,scale:.96},{opacity:1,y:0,scale:1,duration:Math.min(.35,span*.22),ease:"power2.out"},0)}}window.__timelines[id]=local}
window.__timelines.main=timeline;
const cues=[...document.querySelectorAll(".caption-copy[data-cues]")];
function send(type,time,message){parent.postMessage({source:"aivid-editor-hyperframes-preview",type,time,message},"*")}
timeline.eventCallback("onUpdate",()=>{const time=timeline.time();for(const span of cues){const list=JSON.parse(span.dataset.cues||"[]");const cue=list.find(c=>time>=c.start&&time<c.end);const text=cue?.text??"";if(span.textContent!==text)span.textContent=text}send("time",time)});
window.addEventListener("error",e=>send("error",0,String(e.message||"Preview failed").slice(0,300)));
timeline.pause(0);send("ready",0);
})();</script></body></html>`;
  const allowedMediaSources = includeMedia ? Object.values(mediaSources) : [];
  const composition = await embedHyperframesGsap(html, allowedMediaSources);
  const issues = await validateHyperframesHtml(composition, {
    width: document.frame.width,
    height: document.frame.height,
    durationSeconds: duration,
  }, allowedMediaSources);
  if (issues.length) throw new Error(`Generated HyperFrames editor composition is invalid: ${issues.join(" ")}`);
  return composition;
}
