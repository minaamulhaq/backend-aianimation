import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { basename, extname } from "node:path";
import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { clipStorage } from "@/lib/clipping/server";
import type { EditorFont } from "@/lib/editor/document";
import { getMcpProject, writeMcpProject } from "@/lib/agent/mcp";
import { isPrivateAddress, parsePublicMediaUrl } from "@/lib/agent/url-safety";

const maxFontBytes = 1024 * 1024;
const formats = {
  ".woff2": { contentType: "font/woff2" as const, signature: "wOF2" },
  ".woff": { contentType: "font/woff" as const, signature: "wOFF" },
  ".ttf": { contentType: "font/ttf" as const, signature: "\u0000\u0001\u0000\u0000" },
  ".otf": { contentType: "font/otf" as const, signature: "OTTO" },
};

async function downloadFont(url: URL, redirects = 0): Promise<{ bytes: Buffer; fileName: string; contentType: EditorFont["contentType"] }> {
  if (redirects > 3) throw new Error("Font URLs may use at most three public HTTPS redirects.");
  parsePublicMediaUrl(url.toString());
  if (isIP(url.hostname)) throw new Error("Use a public HTTPS hostname for font imports.");
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) throw new Error("This font URL resolves to a non-public network and cannot be imported.");
  const address = addresses[0]!;
  const result = await new Promise<{ status: number; location?: string; bytes: Buffer }>((resolve, reject) => {
    const request = httpsRequest(url, {
      method: "GET",
      timeout: 20_000,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
    }, (response) => {
      const status = response.statusCode ?? 500;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        resolve({ status, location: new URL(response.headers.location, url).toString(), bytes: Buffer.alloc(0) });
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`The font source returned HTTP ${status}.`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxFontBytes) response.destroy(new Error("Font files must be 1 MB or smaller."));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve({ status, bytes: Buffer.concat(chunks) }));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("The font source took too long to respond.")));
    request.on("error", reject);
    request.end();
  });
  if (result.location) return downloadFont(new URL(result.location), redirects + 1);
  const fileName = basename(decodeURIComponent(url.pathname.split("/").pop() || "font")).slice(0, 150);
  const extension = extname(fileName).toLowerCase();
  const format = formats[extension as keyof typeof formats];
  if (!format || result.bytes.length < 4 || result.bytes.subarray(0, 4).toString("binary") !== format.signature) {
    throw new Error("Font URL must point directly to a valid WOFF2, WOFF, TTF, or OTF file.");
  }
  return { bytes: result.bytes, fileName, contentType: format.contentType };
}

export async function importProjectFont({ userId, projectId, sourceUrl, family, weight, style }: {
  userId: string;
  projectId?: string;
  sourceUrl: string;
  family: string;
  weight: number;
  style: "normal" | "italic";
}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$/.test(family)) throw new Error("Font family can use letters, numbers, spaces, dots, underscores, and hyphens.");
  if (!Number.isInteger(weight) || weight < 100 || weight > 900) throw new Error("Font weight must be an integer from 100 to 900.");
  const project = await getMcpProject(userId, projectId);
  const file = await downloadFont(parsePublicMediaUrl(sourceUrl));
  const id = randomUUID();
  const key = `editor-fonts/${userId}/${project.id}/${id}/${file.fileName}`;
  const font: EditorFont = { id, family, key, fileName: file.fileName, contentType: file.contentType, size: file.bytes.length, weight, style };
  const { bucket, client } = clipStorage();
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: file.bytes, ContentLength: file.bytes.length, ContentType: file.contentType, Metadata: { owner: userId, project: project.id, font: id } }));
  try {
    const result = await writeMcpProject(userId, project.id, (document) => {
      if ((document.fonts ?? []).length >= 8) throw new Error("A project can have up to 8 custom fonts.");
      if ((document.fonts ?? []).reduce((total, item) => total + item.size, 0) + font.size > 4 * 1024 * 1024) throw new Error("Custom font files in a project can use up to 4 MB in total.");
      if ((document.fonts ?? []).some((item) => item.family.toLowerCase() === family.toLowerCase() && item.weight === weight && item.style === style)) {
        throw new Error(`Font ${family} (${weight} ${style}) is already registered in this project.`);
      }
      return { ...document, fonts: [...(document.fonts ?? []), font] };
    });
    return { project: result.project, draftId: result.draftId, font };
  } catch (error) {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined);
    throw error;
  } finally {
    client.destroy();
  }
}
