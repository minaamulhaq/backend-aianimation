import { check } from "@/lib/code-clips/validate";
import { parseHTML } from "linkedom";
import selectorParser from "postcss-selector-parser";

const allowedTags = new Set([
  "div", "span", "p", "strong", "em", "small", "h1", "h2", "h3", "svg", "g", "path", "circle", "rect",
  "line", "polyline", "polygon", "ellipse", "text", "tspan", "title", "defs", "lineargradient", "radialgradient", "stop", "clippath",
  "filter", "fegaussianblur", "fecolormatrix", "femerge", "femergenode", "mask",
]);
const allowedAttributes = new Set([
  "id", "class", "viewbox", "preserveaspectratio", "d", "fill", "stroke", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "fill-rule", "cx", "cy", "r", "x", "y", "x1", "x2", "y1", "y2", "width", "height",
  "rx", "ry", "points", "transform", "opacity", "offset", "gradientunits", "gradienttransform", "stop-color",
  "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline", "dx", "dy", "rotate", "letter-spacing",
  "stop-opacity", "stroke-dasharray", "stroke-dashoffset", "vector-effect", "filter", "clip-path", "mask", "xmlns", "role", "aria-label", "aria-labelledby", "aria-describedby", "aria-hidden",
]);
const allowedScriptNodes = new Set([
  "Program", "ExpressionStatement", "VariableDeclaration", "VariableDeclarator", "CallExpression", "MemberExpression",
  "Identifier", "Literal", "ObjectExpression", "Property", "ArrayExpression", "UnaryExpression", "BinaryExpression",
  "LogicalExpression", "ConditionalExpression", "TemplateLiteral", "TemplateElement", "ChainExpression",
]);

const allowedMathMembers = new Set(["abs", "ceil", "floor", "max", "min", "round", "sign", "sqrt", "PI", "E"]);
const deterministicMathFunctions: Record<string, (...values: number[]) => number> = {
  abs: Math.abs,
  ceil: Math.ceil,
  floor: Math.floor,
  max: Math.max,
  min: Math.min,
  round: Math.round,
  sign: Math.sign,
  sqrt: Math.sqrt,
};
const allowedMathFunctions = new Set(Object.keys(deterministicMathFunctions));
const allowedTweenProperties = new Set([
  "duration", "delay", "ease", "stagger",
  "x", "y", "z", "xPercent", "yPercent", "zIndex", "scale", "scaleX", "scaleY",
  "rotation", "rotationX", "rotationY", "rotationZ", "skewX", "skewY", "transformOrigin",
  "opacity", "autoAlpha", "width", "height", "top", "right", "bottom", "left",
  "color", "fill", "stroke", "strokeWidth", "strokeDasharray", "strokeDashoffset", "backgroundColor", "borderColor", "borderWidth",
  "borderRadius", "boxShadow", "textShadow", "filter", "clipPath", "letterSpacing", "fontSize",
  "fontWeight", "lineHeight", "visibility",
]);

function evaluateDeterministicNumber(node: unknown): number | null {
  if (!node || typeof node !== "object") return null;
  const value = node as Record<string, unknown>;
  if (value.type === "Literal") return typeof value.value === "number" && Number.isFinite(value.value) ? value.value : null;
  if (value.type === "UnaryExpression" && ["+", "-"].includes(String(value.operator))) {
    const operand = evaluateDeterministicNumber(value.argument);
    if (operand === null) return null;
    const result = value.operator === "-" ? -operand : operand;
    return Number.isFinite(result) ? result : null;
  }
  if (value.type === "BinaryExpression" && ["+", "-", "*", "/", "%", "**"].includes(String(value.operator))) {
    const left = evaluateDeterministicNumber(value.left);
    const right = evaluateDeterministicNumber(value.right);
    if (left === null || right === null) return null;
    let result: number;
    switch (value.operator) {
      case "+": result = left + right; break;
      case "-": result = left - right; break;
      case "*": result = left * right; break;
      case "/": result = right === 0 ? Number.NaN : left / right; break;
      case "%": result = right === 0 ? Number.NaN : left % right; break;
      case "**": result = left ** right; break;
      default: return null;
    }
    return Number.isFinite(result) ? result : null;
  }
  if (value.type === "MemberExpression" && value.computed !== true) {
    const object = value.object as Record<string, unknown> | undefined;
    const property = value.property as Record<string, unknown> | undefined;
    if (object?.type === "Identifier" && object.name === "Math" && property?.type === "Identifier") {
      if (property.name === "PI") return Math.PI;
      if (property.name === "E") return Math.E;
    }
    return null;
  }
  if (value.type === "CallExpression") {
    const callee = value.callee as Record<string, unknown> | undefined;
    const object = callee?.type === "MemberExpression" ? callee.object as Record<string, unknown> | undefined : undefined;
    const method = callee?.type === "MemberExpression" ? callee.property as Record<string, unknown> | undefined : undefined;
    if (object?.type !== "Identifier" || object.name !== "Math" || method?.type !== "Identifier" || !allowedMathFunctions.has(String(method.name)) || !Array.isArray(value.arguments)) return null;
    const args = value.arguments.map(evaluateDeterministicNumber);
    if (args.some((argument) => argument === null)) return null;
    const result = deterministicMathFunctions[String(method.name)];
    if (!result) return null;
    const evaluated = result(...args as number[]);
    return Number.isFinite(evaluated) ? evaluated : null;
  }
  return null;
}

function validateTweenValue(node: unknown, propertyName: string) {
  const numericValue = evaluateDeterministicNumber(node);
  if (numericValue !== null) {
    if (propertyName === "ease") throw new Error("GSAP ease must be a supported string value.");
    if (["duration", "delay", "stagger"].includes(propertyName) && (numericValue < 0 || numericValue > 1800)) {
      throw new Error("GSAP duration, delay, and stagger values must be between 0 and 1800 seconds.");
    }
    return;
  }
  const value = node && typeof node === "object" ? node as Record<string, unknown> : null;
  const isTiming = ["duration", "delay", "stagger"].includes(propertyName);
  if (!isTiming && propertyName !== "ease" && value?.type === "Literal" && typeof value.value === "string" &&
    !/(?:https?:\/\/|\bdata:|javascript:|url\s*\(|expression\s*\(|@import|<\s*\/?script|(?:[+-]=\s*)?random\s*\()/i.test(value.value)) return;
  if (propertyName === "ease" && value?.type === "Literal" && typeof value.value === "string" && !/[<>]|url\s*\(/i.test(value.value)) return;
  throw new Error("GSAP tween values must be safe strings, literals, or deterministic Math expressions; timing controls must be numeric.");
}

function validateTweenVars(node: Record<string, unknown> | undefined) {
  if (node?.type !== "ObjectExpression" || !Array.isArray(node.properties)) {
    throw new Error("GSAP tween values must be a plain object using supported visual properties.");
  }
  let hasPositiveDuration = false;
  let hasVisualProperty = false;
  let durationSeconds = 0;
  let delaySeconds = 0;
  let staggerSeconds = 0;
  for (const rawProperty of node.properties) {
    const property = rawProperty as Record<string, unknown>;
    const key = property.key as Record<string, unknown> | undefined;
    const name = key?.type === "Identifier" ? key.name : key?.type === "Literal" ? key.value : undefined;
    if (property.type !== "Property" || property.computed === true || property.kind !== "init" || typeof name !== "string" || !allowedTweenProperties.has(name)) {
      throw new Error("GSAP tween values may only use supported visual properties and timing controls.");
    }
    validateTweenValue(property.value, name);
    if (name === "duration") {
      const duration = evaluateDeterministicNumber(property.value);
      hasPositiveDuration = duration !== null && duration > 0;
      durationSeconds = duration ?? 0;
    }
    else if (name === "delay") delaySeconds = evaluateDeterministicNumber(property.value) ?? 0;
    else if (name === "stagger") staggerSeconds = evaluateDeterministicNumber(property.value) ?? 0;
    else if (!(["delay", "ease", "stagger"] as string[]).includes(name)) hasVisualProperty = true;
  }
  return { hasPositiveDuration, hasVisualProperty, durationSeconds, delaySeconds, staggerSeconds };
}

export function scopeHyperframesCss(css: string, scopeClass: string, namespace = "") {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  if (!source) return "";
  if (/[<>]|@|url\s*\(|expression\s*\(|javascript:|behavior\s*:|-moz-binding|\\/i.test(source)) {
    throw new Error("Custom animation CSS cannot load external resources or use browser behaviors.");
  }
  const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const remainder = source.replace(/([^{}]+)\{([^{}]*)\}/g, "").trim();
  if (remainder || !rules.length) throw new Error("Custom animation CSS must use flat selector { property: value; } rules.");
  return rules.map((rule) => {
    const selectors: string[] = [];
    try {
      selectorParser((root) => root.each((node) => {
        if (node.type !== "selector") throw new Error("Custom animation CSS contains an invalid selector.");
        const selector = node.toString().trim();
        if (!selector || /^(?:html|body|:root|\*)\b/i.test(selector) || selector.includes("&")) {
          throw new Error("Custom animation CSS selectors must target elements inside the animation layer.");
        }
        if (namespace) node.walkIds((id) => { id.value = `${hyperframesIdPrefix(namespace)}${id.value}`; });
        selectors.push(node.toString());
      })).processSync(rule[1]);
    } catch (error) {
      if (error instanceof Error && error.message.includes("must target elements")) throw error;
      throw new Error("Custom animation CSS contains an invalid selector.");
    }
    return `${selectors.map((selector) => `.${scopeClass} ${selector}`).join(",")} {${rule[2]}}`;
  }).join("\n");
}

export function namespaceHyperframesMarkup(markup: string, namespace: string) {
  const prefix = hyperframesIdPrefix(namespace);
  const idPattern = /\s+id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const ids = new Map<string, string>();
  for (const match of markup.matchAll(idPattern)) {
    const id = match[1] ?? match[2] ?? match[3] ?? "";
    ids.set(id, `${prefix}${id}`);
  }

  const attributePattern = /\s+([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  return markup.replace(/(<\/?[a-z][\w:-]*\b)([^>]*>)/gi, (tag, opening, attributes: string) => {
    const rewrittenAttributes = attributes.replace(attributePattern, (attribute, rawName, doubleQuoted, singleQuoted, unquoted) => {
      const name = String(rawName).toLowerCase();
      const value = String(doubleQuoted ?? singleQuoted ?? unquoted ?? "");
      let rewritten = value;
      if (name === "id") rewritten = ids.get(value) ?? value;
      else if (name === "aria-labelledby" || name === "aria-describedby") {
        rewritten = value.split(/\s+/).map((id) => ids.get(id) ?? id).join(" ");
      }
      rewritten = rewritten.replace(/url\(\s*(['"]?)#([a-zA-Z][\w:.-]{0,127})\1\s*\)/gi, (reference, quote, id) => {
        const scopedId = ids.get(String(id));
        return scopedId ? `url(${quote}#${scopedId}${quote})` : reference;
      });
      if (rewritten === value) return attribute;
      const equalsIndex = attribute.indexOf("=");
      const left = attribute.slice(0, equalsIndex + 1);
      const quote = doubleQuoted !== undefined ? '"' : singleQuoted !== undefined ? "'" : "";
      return `${left}${quote}${rewritten}${quote}`;
    });
    return `${opening}${rewrittenAttributes}`;
  });
}

function hyperframesIdPrefix(namespace: string) {
  return `hf-${namespace.replace(/[^a-zA-Z0-9_-]/g, "")}-`;
}

function namespaceHyperframesSelector(selector: string, namespace: string) {
  const prefix = hyperframesIdPrefix(namespace);
  return selectorParser((root) => {
    root.walkIds((id) => { id.value = `${prefix}${id.value}`; });
  }).processSync(selector);
}

export function validateHyperframesAnimation({ markup, css, animation, namespace = "validation", durationSeconds }: { markup: string; css: string; animation: string; namespace?: string; durationSeconds?: number }) {
  if (durationSeconds !== undefined && (!Number.isFinite(durationSeconds) || durationSeconds <= 0)) {
    throw new Error("Custom HyperFrames animation duration must be a positive finite number of seconds.");
  }
  if (new TextEncoder().encode(markup).length > 24_000 || new TextEncoder().encode(css).length > 16_000 || new TextEncoder().encode(animation).length > 16_000) {
    throw new Error("Custom HyperFrames layers are limited to 24 KB of markup and 16 KB each of CSS and animation code.");
  }
  if (!animation.trim()) throw new Error("Add GSAP timeline calls to animate the custom layer.");
  if (/\brepeat\s*:/.test(animation)) throw new Error("Custom GSAP animation must use one finite pass; repeating timelines are not allowed.");
  if (!markup.trim() || !/<(?:div|span|svg)\b/i.test(markup)) throw new Error("Add at least one div, span, or SVG element to the custom animation markup.");
  if (/\bstyle\s*=/i.test(markup)) {
    throw new Error('Inline style attributes are not allowed in custom animation markup. Put the declarations in the css field and target a class, for example markup `<div class="panel">...</div>` with CSS `.panel{background:#111;color:#fff}`.');
  }
  if (/<!--|<!doctype|<\?|\bon[a-z]+\s*=|\b(?:src|href|action|formaction)\s*=|javascript:/i.test(markup)) {
    throw new Error("Custom markup cannot include scripts, inline styles, event handlers, links, or external assets.");
  }
  const tags = [...markup.matchAll(/<\/?([a-z][\w:-]*)\b([^>]*)>/gi)];
  if (markup.replace(/<\/?[a-z][\w:-]*\b[^>]*>/gi, "").includes("<")) throw new Error("Custom markup contains malformed HTML.");
  const ids = new Set<string>();
  for (const [, tag, attrs] of tags) {
    if (!allowedTags.has(tag.toLowerCase())) throw new Error(`The <${tag}> tag is not allowed in custom animation markup.`);
    const attributePattern = /\s+([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    const parsedAttributes = [...attrs.matchAll(attributePattern)];
    if (attrs.replace(attributePattern, "").replace(/\/\s*$/, "").trim()) throw new Error("Custom animation markup contains an invalid or unsupported attribute.");
    for (const attr of parsedAttributes) {
      if (!allowedAttributes.has(attr[1].toLowerCase())) throw new Error(`The ${attr[1]} attribute is not allowed in custom animation markup.`);
      if (attr[1].toLowerCase() === "id") {
        const id = attr[2] ?? attr[3] ?? attr[4] ?? "";
        if (!/^[a-zA-Z][\w:.-]{0,127}$/.test(id) || ids.has(id)) throw new Error("Custom animation SVG IDs must be unique, simple identifiers.");
        ids.add(id);
      }
    }
  }
  const localReferences = [...markup.matchAll(/url\(\s*(['"]?)#([a-zA-Z][\w:.-]{0,127})\1\s*\)/gi)];
  if (/url\s*\(/i.test(markup.replace(/url\(\s*(['"]?)#[a-zA-Z][\w:.-]{0,127}\1\s*\)/gi, ""))) {
    throw new Error("Custom animation markup may reference only local SVG definitions; external URLs are not allowed.");
  }
  if (localReferences.some((reference) => !ids.has(reference[2]))) {
    throw new Error("Custom animation SVG references must point to an ID defined in the same layer.");
  }
  scopeHyperframesCss(css, "hf-validation-scope", namespace);
  const scopedMarkup = namespaceHyperframesMarkup(markup, namespace);
  const selectorRoot = parseHTML(`<div data-validation-root>${scopedMarkup}</div>`).document.querySelector("[data-validation-root]");
  if (!selectorRoot) throw new Error("Custom animation markup could not be parsed.");
  const prelude = "const root=null;const tl=null;const gsap=null;";
  const ast = check(`${prelude}${animation}`) as unknown as Record<string, unknown>;
  const selectorEdits: Array<{ start: number; end: number; value: string }> = [];
  let hasVisualTween = false;
  let timelineEndSeconds = 0;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const value = node as Record<string, unknown>;
    if (typeof value.type === "string") {
      if (!allowedScriptNodes.has(value.type)) throw new Error(`Custom animation JavaScript cannot use ${value.type} expressions; use finite GSAP timeline calls.`);
      if (value.type === "Identifier" && value.name === "gsap") throw new Error("GSAP is initialized for the custom layer; use the provided tl timeline directly.");
      if (value.type === "Property" && value.computed === true) throw new Error("Computed property access is not allowed in custom animation code.");
      if (value.type === "CallExpression") {
        const callee = value.callee as Record<string, unknown> | undefined;
        const object = callee?.type === "MemberExpression" ? callee.object as Record<string, unknown> : undefined;
        const method = callee?.type === "MemberExpression" && !callee.computed ? (callee.property as Record<string, unknown>)?.name : undefined;
        const objectName = object?.type === "Identifier" ? object.name : undefined;
        if (callee?.type === "Identifier" && !["parseFloat", "parseInt", "isFinite", "isNaN"].includes(String(callee.name))) {
          throw new Error("Custom animation code can only call local GSAP timeline, layer query, and numeric helper methods.");
        }
        if (callee?.type === "MemberExpression" && !["root", "tl", "Math"].includes(String(objectName))) {
          throw new Error("Custom animation code can only call methods on its layer, local timeline, or Math.");
        }
        if (objectName === "gsap") throw new Error("GSAP is initialized for the custom layer; use the provided tl timeline directly.");
        if (objectName === "Math" && !allowedMathFunctions.has(String(method))) throw new Error("Only deterministic numeric Math functions are allowed in custom animation code.");
        if (objectName === "root" && !["querySelector", "querySelectorAll"].includes(String(method))) {
          throw new Error("Custom animation code may only query elements inside its own layer.");
        }
        if (objectName === "root") {
          const args = value.arguments as Array<Record<string, unknown>> | undefined;
          const selectorNode = args?.[0];
          if (args?.length !== 1 || selectorNode?.type !== "Literal" || typeof selectorNode.value !== "string") {
            throw new Error("Layer query selectors must be one string literal so their targets can be checked before rendering.");
          }
          const namespacedSelector = namespaceHyperframesSelector(selectorNode.value, namespace);
          let hasTarget = false;
          try {
            hasTarget = method === "querySelector"
              ? selectorRoot.querySelector(namespacedSelector) !== null
              : selectorRoot.querySelectorAll(namespacedSelector).length > 0;
          } catch {
            throw new Error(`The layer selector \"${selectorNode.value}\" is not valid CSS.`);
          }
          if (!hasTarget) throw new Error(`The layer selector \"${selectorNode.value}\" does not match any element in the custom animation markup.`);
          if (namespacedSelector !== selectorNode.value) {
            selectorEdits.push({ start: selectorNode.start as number, end: selectorNode.end as number, value: JSON.stringify(namespacedSelector) });
          }
        }
        if (objectName === "tl" && !["to", "from", "fromTo", "set"].includes(String(method))) {
          throw new Error("Custom animation code can only add finite GSAP tweens to its local timeline.");
        }
        if (objectName === "tl") {
          const args = value.arguments as unknown[] | undefined;
          const target = args?.[0] as Record<string, unknown> | undefined;
          const query = target?.type === "CallExpression" ? target.callee as Record<string, unknown> : null;
          const queryObject = query?.type === "MemberExpression" ? query.object as Record<string, unknown> : null;
          const queryMethod = query?.type === "MemberExpression" && !query.computed ? (query.property as Record<string, unknown>)?.name : null;
          if (queryObject?.type !== "Identifier" || queryObject.name !== "root" || !["querySelector", "querySelectorAll"].includes(String(queryMethod))) {
            throw new Error("GSAP tweens must target elements returned by root.querySelector() or root.querySelectorAll().");
          }
          if (method === "fromTo") validateTweenVars(args?.[1] as Record<string, unknown> | undefined);
          const tweenVars = method === "fromTo" ? args?.[2] as Record<string, unknown> | undefined : args?.[1] as Record<string, unknown> | undefined;
          const { hasPositiveDuration, hasVisualProperty, durationSeconds: tweenDuration, delaySeconds: tweenDelay, staggerSeconds } = validateTweenVars(tweenVars);
          if (method === "set" ? !hasVisualProperty : !hasPositiveDuration || !hasVisualProperty) {
            throw new Error("Custom GSAP animation must include a visual property tween with a positive duration; tl.set may initialize visual properties before a tween.");
          }
          if (method !== "set") hasVisualTween = true;
          const positionIndex = method === "fromTo" ? 3 : 2;
          const explicitPosition = Boolean(args && args.length > positionIndex);
          const position = explicitPosition ? evaluateDeterministicNumber(args?.[positionIndex]) : timelineEndSeconds;
          if (position === null || position < 0 || position > 1800) {
            throw new Error("GSAP tween positions must be finite seconds between 0 and 1800.");
          }
          if (method !== "set") {
            const selectorNode = (target?.arguments as Array<Record<string, unknown>> | undefined)?.[0];
            const targetCount = queryMethod === "querySelectorAll" && selectorNode?.type === "Literal" && typeof selectorNode.value === "string"
              ? selectorRoot.querySelectorAll(namespaceHyperframesSelector(selectorNode.value, namespace)).length
              : 1;
            const tweenEnd = position + tweenDelay + tweenDuration + staggerSeconds * Math.max(0, targetCount - 1);
            if (tweenEnd > 1800) throw new Error("Custom GSAP timeline must finish within the 30-minute editor preview limit.");
            timelineEndSeconds = Math.max(timelineEndSeconds, tweenEnd);
            if (durationSeconds !== undefined && tweenEnd > durationSeconds + 0.000001) {
              throw new Error(`Custom GSAP motion ends at ${tweenEnd.toFixed(3)} seconds, after the layer duration of ${durationSeconds.toFixed(3)} seconds.`);
            }
          }
        }
      }
      if (value.type === "MemberExpression") {
        const object = value.object as Record<string, unknown> | undefined;
        const objectName = object?.type === "Identifier" ? object.name : undefined;
        const property = value.computed ? undefined : (value.property as Record<string, unknown> | undefined)?.name;
        if (!["root", "tl", "Math"].includes(String(objectName))) throw new Error("Custom animation code may only access its layer, local timeline, and deterministic Math values.");
        if (objectName === "root" && !["querySelector", "querySelectorAll"].includes(String(property))) throw new Error("Custom animation code may only query elements inside its own layer.");
        if (objectName === "tl" && !["to", "from", "fromTo", "set"].includes(String(property))) throw new Error("Custom animation code can only add finite GSAP tweens to its local timeline.");
        if (objectName === "gsap") throw new Error("GSAP is initialized for the custom layer; use the provided tl timeline directly.");
        if (objectName === "Math" && !allowedMathMembers.has(String(property))) throw new Error("Only deterministic numeric Math helpers are allowed in custom animation code.");
      }
    }
    for (const child of Object.values(value)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === "object") visit(child);
    }
  };
  (ast.body as unknown[]).slice(3).forEach(visit);
  if (!hasVisualTween) throw new Error("Custom HyperFrames animation needs at least one timed visual tween.");
  let namespacedAnimation = animation;
  for (const edit of selectorEdits.sort((a, b) => b.start - a.start)) {
    const start = edit.start - prelude.length;
    const end = edit.end - prelude.length;
    namespacedAnimation = `${namespacedAnimation.slice(0, start)}${edit.value}${namespacedAnimation.slice(end)}`;
  }
  return namespacedAnimation;
}
