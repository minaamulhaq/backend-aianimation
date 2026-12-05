import { editorCodeHelpers } from "./runtime-helpers";

const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<void>>();
const failed = new Set<string>();

/** Loads only project-owned image URLs passed by the editor/Remotion frame renderer. */
export function preloadCodeImages(urls: string[]) {
  return Promise.all(urls.map((url) => {
    if (images.has(url)) return Promise.resolve();
    if (failed.has(url)) return Promise.resolve();
    const cached = pending.get(url);
    if (cached) return cached;
    const promise = new Promise<void>((resolve) => {
      if (typeof Image === "undefined") return resolve();
      const image = new Image();
      image.crossOrigin = "anonymous";
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (ok) images.set(url, image); else failed.add(url);
        resolve();
      };
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.src = url;
      if (typeof image.decode === "function") image.decode().then(() => finish(true)).catch(() => undefined);
    }).finally(() => pending.delete(url));
    pending.set(url, promise);
    return promise;
  }));
}

/** `M.image` accepts an internal project media ID, never an arbitrary URL. */
export function createEditorCodeHelpers(mediaUrls: Record<string, string>) {
  return Object.freeze(Object.assign(Object.create(null), editorCodeHelpers, {
    image: (mediaId: unknown) => {
      const url = typeof mediaId === "string" ? mediaUrls[mediaId] : undefined;
      if (!url) return null;
      return images.get(url) ?? null;
    },
  }));
}
