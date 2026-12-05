import { isIP } from "node:net";

/** Reject non-global destinations before fetching user-supplied media URLs. */
export function isPrivateAddress(ip: string) {
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a! >= 224 || (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) ||
      (a === 192 && (b === 0 || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0);
  }
  if (isIP(ip) !== 6) return true;
  const value = ip.toLowerCase();
  const [first, second] = value.split(":");
  const firstGroup = Number.parseInt(first || "0", 16);
  const secondGroup = Number.parseInt(second || "0", 16);
  const globalUnicast = firstGroup >= 0x2000 && firstGroup <= 0x3fff;
  return !globalUnicast || (firstGroup === 0x2001 && (secondGroup === 0 || secondGroup === 0x0db8)) ||
    firstGroup === 0x2002 || (firstGroup === 0x3fff && secondGroup <= 0x0fff);
}

export function parsePublicMediaUrl(sourceUrl: string) {
  const url = new URL(sourceUrl);
  if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || url.password || !url.hostname) {
    throw new Error("Only direct HTTPS media URLs on the standard HTTPS port are supported.");
  }
  return url;
}
