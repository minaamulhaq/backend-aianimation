import "server-only";

import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { EditorDocument } from "@/lib/editor/document";
import { clipStorage } from "@/lib/clipping/server";

const mimeByFontType = {
  "font/woff2": "font/woff2",
  "font/woff": "font/woff",
  "font/ttf": "font/ttf",
  "font/otf": "font/otf",
} as const;

export async function getEditorFontDataUrls({ userId, projectId, document }: {
  userId: string;
  projectId: string;
  document: EditorDocument;
}) {
  const fonts = document.fonts ?? [];
  if (!fonts.length) return {};
  const { bucket, client } = clipStorage();
  try {
    return Object.fromEntries(await Promise.all(fonts.map(async (font) => {
      if (!font.id || !font.key.startsWith(`editor-fonts/${userId}/${projectId}/${font.id}/`) || font.size > 1024 * 1024) {
        throw new Error(`Custom font ${font.family} is missing or does not belong to this project.`);
      }
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: font.key }));
      if (!object.Body) throw new Error(`Custom font ${font.family} could not be loaded from project storage.`);
      const bytes = await object.Body.transformToByteArray();
      if (!bytes.length || bytes.length > 1024 * 1024 || bytes.length !== font.size) throw new Error(`Custom font ${font.family} failed its stored size check.`);
      return [font.id, `data:${mimeByFontType[font.contentType]};base64,${Buffer.from(bytes).toString("base64")}`];
    })));
  } finally {
    client.destroy();
  }
}
