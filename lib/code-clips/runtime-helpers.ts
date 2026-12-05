/** Pure, deterministic Canvas helpers exposed to sandboxed custom code elements. */
const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const lerp = (a: number, b: number, amount: number) => a + (b - a) * amount;
const map = (value: number, inA: number, inB: number, outA = 0, outB = 1, clampResult = true) => {
  const amount = inA === inB ? 0 : (value - inA) / (inB - inA);
  return lerp(outA, outB, clampResult ? clamp(amount) : amount);
};

const easings = Object.freeze({
  linear: (x: number) => x,
  in: (x: number) => x * x,
  out: (x: number) => 1 - (1 - x) ** 2,
  inOut: (x: number) => x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2,
  inCubic: (x: number) => x ** 3,
  outCubic: (x: number) => 1 - (1 - x) ** 3,
  inOutCubic: (x: number) => x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2,
  outQuint: (x: number) => 1 - (1 - x) ** 5,
  outExpo: (x: number) => x >= 1 ? 1 : 1 - 2 ** (-10 * x),
  outBack: (x: number) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2,
  outBounce: (x: number) => {
    const n = 7.5625; const d = 2.75;
    if (x < 1 / d) return n * x * x;
    if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75;
    if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375;
    return n * (x - 2.625 / d) ** 2 + 0.984375;
  },
  outElastic: (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI / 3)) + 1,
});
type EaseName = keyof typeof easings;
const easeAliases: Readonly<Record<string, EaseName>> = Object.freeze({
  ease: "inOut",
  easeIn: "in",
  easeOut: "out",
  easeInOut: "inOut",
  "ease-in": "in",
  "ease-out": "out",
  "ease-in-out": "inOut",
  easeInCubic: "inCubic",
  easeOutCubic: "outCubic",
  easeInOutCubic: "inOutCubic",
  easeOutQuint: "outQuint",
  easeOutExpo: "outExpo",
  easeOutBack: "outBack",
  easeOutBounce: "outBounce",
  easeOutElastic: "outElastic",
});
const resolveEaseName = (name: string): EaseName =>
  Object.hasOwn(easings, name) ? name as EaseName : easeAliases[name] ?? "inOut";
// Support both M.ease(progress) and named easings like M.ease.outCubic(progress).
// Unknown names fall back to inOut so generated code cannot break preview rendering.
const ease = Object.freeze(Object.assign(
  (progress: number, name: string = "inOut") => easings[resolveEaseName(name)](clamp(progress)),
  easings,
));

const spring = (progress: number, options?: { damping?: number; frequency?: number }) => {
  if (progress <= 0) return 0;
  return 1 - Math.exp(-(options?.damping ?? 6) * progress) * Math.cos(2 * Math.PI * (options?.frequency ?? 1.6) * progress);
};
const rand = (seed: number) => {
  let value = Math.imul((seed * 2654435761) | 0, 1597334677) >>> 0;
  value ^= value >>> 15; value = Math.imul(value, 2246822519) >>> 0; value ^= value >>> 13;
  return (value >>> 0) / 4294967296;
};
const noise2 = (x: number, y: number) => {
  const xi = Math.floor(x); const yi = Math.floor(y); const xf = x - xi; const yf = y - yi;
  const corner = (cx: number, cy: number) => rand(cx * 374761393 + cy * 668265263);
  const sx = xf * xf * (3 - 2 * xf); const sy = yf * yf * (3 - 2 * yf);
  return lerp(lerp(corner(xi, yi), corner(xi + 1, yi), sx), lerp(corner(xi, yi + 1), corner(xi + 1, yi + 1), sx), sy);
};

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius = 0) => {
  const r = clamp(radius, 0, Math.min(Math.abs(width), Math.abs(height)) / 2);
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r); ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r); ctx.closePath();
};
const fitText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number) => {
  const withSize = (value: number) => /\d*\.?\d+px/.test(ctx.font) ? ctx.font.replace(/\d*\.?\d+px/, `${value}px`) : `${value}px sans-serif`;
  ctx.font = withSize(size);
  const measured = ctx.measureText(String(text)).width;
  const fitted = measured > maxWidth && measured > 0 ? Math.max(1, Math.floor(size * maxWidth / measured)) : size;
  ctx.font = withSize(fitted);
  return fitted;
};
const font = (family: string, weight = 400, size = 32, style = "normal") =>
  `${style === "italic" ? "italic " : ""}${weight} ${size}px "${String(family).replaceAll('"', "")}", sans-serif`;

type RGBA = [number, number, number, number];
function parseColor(input: string): RGBA {
  const value = String(input).trim();
  let hex = /^#([\da-f]{3,8})$/i.exec(value)?.[1];
  if (hex) {
    if (hex.length <= 4) hex = [...hex].map((char) => char + char).join("");
    const component = (index: number) => parseInt(hex!.slice(index, index + 2), 16);
    return [component(0), component(2), component(4), hex.length === 8 ? component(6) / 255 : 1];
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(value)?.[1];
  if (rgb) {
    const [r, g, b, a = "1"] = rgb.split(/[\s,/]+/).filter(Boolean);
    return [Number(r), Number(g), Number(b), Number(a)];
  }
  return [0, 0, 0, 1];
}
const rgba = ([r, g, b, a]: RGBA) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;
const mix = (a: string, b: string, amount: number) => {
  const colorA = parseColor(a); const colorB = parseColor(b);
  return rgba([0, 1, 2, 3].map((index) => lerp(colorA[index]!, colorB[index]!, clamp(amount))) as RGBA);
};
const alpha = (color: string, opacity: number) => {
  const [r, g, b] = parseColor(color);
  return rgba([r, g, b, clamp(opacity)]);
};
const pathCache = new Map<string, Path2D>();
const path = (data: string) => {
  const key = String(data);
  let cached = pathCache.get(key);
  if (!cached) {
    if (pathCache.size > 200) pathCache.clear();
    cached = new Path2D(key);
    pathCache.set(key, cached);
  }
  return cached;
};

export const editorCodeHelpers = Object.freeze(Object.assign(Object.create(null), {
  clamp, lerp, map, ease, spring, rand, noise2, roundRect, fitText, font, mix, alpha, path,
}));
