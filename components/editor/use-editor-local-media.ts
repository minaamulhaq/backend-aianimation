"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorAsset } from "@/lib/editor/document";
import { deleteEditorMedia, editorMediaKey, getOrCacheEditorMedia, readEditorMedia, saveEditorMedia } from "@/lib/editor/local-media";

type PreviewAsset = EditorAsset & { previewUrl: string };

export function useEditorLocalMedia(userId: string, projectId: string, assets: PreviewAsset[], priorityAssetId: string, allowNetworkCaching: boolean) {
  const urls = useRef(new Map<string, string>());
  const removedIds = useRef(new Set<string>());
  const pendingCacheWrites = useRef(new Map<string, Promise<void>>());
  const scope = `${userId}:${projectId}`;
  const [sourceState, setSourceState] = useState<{ scope: string; sources: Record<string, string> }>({ scope, sources: {} });
  const sources = sourceState.scope === scope ? sourceState.sources : {};
  // Assets are often re-created by the workspace on ordinary renders. Depend on
  // their metadata signature so restoration does not restart on each render.
  const assetSignature = assets.map((asset) => [asset.id, asset.previewUrl, asset.contentType, asset.size].join("|")).join("\n");

  const addLocalMedia = useCallback((assetId: string, blob: Blob) => {
    const scopedId = `${scope}:${assetId}`;
    if (removedIds.current.has(scopedId)) return "";
    const existing = urls.current.get(scopedId);
    if (existing) return existing;
    const localUrl = URL.createObjectURL(blob);
    urls.current.set(scopedId, localUrl);
    setSourceState((current) => {
      const existingSources = current.scope === scope ? current.sources : {};
      return existingSources[assetId] ? current : { scope, sources: { ...existingSources, [assetId]: localUrl } };
    });
    const key = editorMediaKey(userId, projectId, assetId);
    const keepKey = priorityAssetId ? editorMediaKey(userId, projectId, priorityAssetId) : undefined;
    const pendingWrite = saveEditorMedia(key, blob, keepKey);
    pendingCacheWrites.current.set(scopedId, pendingWrite);
    void pendingWrite.finally(() => {
      if (pendingCacheWrites.current.get(scopedId) === pendingWrite) pendingCacheWrites.current.delete(scopedId);
    }).catch(() => undefined);
    return localUrl;
  }, [userId, projectId, priorityAssetId, scope]);

  const removeLocalMedia = useCallback((assetId: string) => {
    const scopedId = `${scope}:${assetId}`;
    removedIds.current.add(scopedId);
    const url = urls.current.get(scopedId);
    if (url) URL.revokeObjectURL(url);
    urls.current.delete(scopedId);
    setSourceState((current) => {
      if (current.scope !== scope || !current.sources[assetId]) return current;
      const sources = { ...current.sources };
      delete sources[assetId];
      return { scope, sources };
    });
    const pendingWrite = pendingCacheWrites.current.get(scopedId);
    void Promise.resolve(pendingWrite).catch(() => undefined)
      .then(() => deleteEditorMedia(editorMediaKey(userId, projectId, assetId)))
      .catch(() => undefined);
  }, [userId, projectId, scope]);

  useEffect(() => {
    let active = true;
    const orderedAssets = [...assets].sort((a, b) => Number(b.id === priorityAssetId) - Number(a.id === priorityAssetId));

    async function restoreAndCache() {
      for (const asset of orderedAssets) {
        if (!active) return;
        if (urls.current.has(`${scope}:${asset.id}`)) continue;
        const key = editorMediaKey(userId, projectId, asset.id);
        const keepKey = priorityAssetId ? editorMediaKey(userId, projectId, priorityAssetId) : undefined;
        // Restore local copies immediately, but do not compete with first playback
        // by downloading whole source videos until the user pauses the preview.
        const cached = await readEditorMedia(key).catch(() => null);
        const blob = cached ?? (allowNetworkCaching ? await getOrCacheEditorMedia(key, asset.previewUrl, keepKey) : null);
        if (active && !removedIds.current.has(`${scope}:${asset.id}`) && blob) addLocalMedia(asset.id, blob);
      }
    }

    void restoreAndCache();
    return () => { active = false; };
  }, [userId, projectId, scope, assetSignature, priorityAssetId, addLocalMedia, allowNetworkCaching]);

  useEffect(() => {
    const ownedUrls = urls.current;
    return () => {
      for (const url of ownedUrls.values()) URL.revokeObjectURL(url);
      ownedUrls.clear();
    };
  }, [scope]);

  return { localSources: sources, addLocalMedia, removeLocalMedia };
}
