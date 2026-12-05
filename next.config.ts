import type { NextConfig } from "next";
import { getRemotionRuntimePackageIncludes } from "./scripts/remotion-runtime-dependencies.cjs";

const remotionRuntimePackageIncludes = getRemotionRuntimePackageIncludes();
const remotionRuntimeTraceIncludes = [
  ...remotionRuntimePackageIncludes,
  "./public/**/*",
  "./remotion/**/*.ts",
  "./remotion/**/*.tsx",
      "./remotion/**/*.css",
  "./node_modules/typescript/lib/**/*",
  "./node_modules/@types/react/**/*",
  "./node_modules/@types/prop-types/**/*",
  "./node_modules/csstype/**/*",
];
const editorMediaRuntimeIncludes = [
  "./node_modules/ffmpeg-static/**/*",
  `./node_modules/ffprobe-static/bin/${process.platform}/${process.arch}/**/*`,
];

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "typescript",
    "@remotion/bundler",
    "@remotion/lambda",
    "@remotion/lambda-client",
    "@hyperframes/producer",
    "@hyperframes/core",
    "@hyperframes/engine",
    "@hyperframes/parsers",
    "@hyperframes/lint",
    "puppeteer",
    "puppeteer-core",
    "esbuild",
    "ffmpeg-static",
    "ffprobe-static",
  ],
  outputFileTracingIncludes: {
    "/api/editor/projects/mcp": [
      // The MCP route renders review frames and reads the bundled SFX library at runtime.
      ...remotionRuntimeTraceIncludes,
      ...editorMediaRuntimeIncludes,
    ],
    "/api/editor/projects/*/hyperframes-preview": [
      // The isolated editor preview embeds this local GSAP build into its HTML response.
      "./node_modules/gsap/dist/gsap.min.js",
    ],
    "/api/projects/*/preview": [
      // The preview route uses esbuild to bundle saved compositions at runtime;
      // these imports are resolved dynamically and must be present in Vercel's
      // serverless function trace.
      "./node_modules/esbuild/**/*",
      "./node_modules/@esbuild/**/*",
      "./node_modules/@remotion/player/**/*",
      "./node_modules/remotion/**/*",
      "./node_modules/react/**/*",
      "./node_modules/react-dom/**/*",
      "./node_modules/scheduler/**/*",
      "./node_modules/lucide-react/**/*",
    ],
    "/api/inngest": [
      // @remotion/bundler invokes Webpack dynamically after Vercel has traced
      // this route. NFT follows Node's CommonJS conditions, while Webpack
      // resolves ESM/browser exports from Remotion Studio and generated TSX.
      // Include the installed runtime dependency closure so both export targets
      // and their transitive modules are present without copying all node_modules.
      ...remotionRuntimeTraceIncludes,
      ...editorMediaRuntimeIncludes,
      "./node_modules/@hyperframes/**/*",
      "./node_modules/gsap/**/*",
      "./node_modules/puppeteer/**/*",
      "./node_modules/puppeteer-core/**/*",
      "./.agents/skills/remotion-best-practices/**/*.md",
      "./.agents/skills/hyperframes/SKILL.md",
      "./.agents/skills/hyperframes/references/motion.md",
    ],
    "/api/internal/remotion-bundle-smoke": remotionRuntimeTraceIncludes,
  },
  /* config options here */
  experimental: {
    agentFeedback: true,
    // Next 16.4.x can repeatedly reload an open tab after a dev-server
    // restart when an API route compiles before the browser reconnects.
    // This avoids restoring the stale Turbopack HMR state that triggers it.
    turbopackFileSystemCacheForDev: false,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
