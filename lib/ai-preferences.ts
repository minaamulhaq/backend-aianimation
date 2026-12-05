import { durations, ratios } from "@/lib/studio";

export type MotionModel = "motion-1" | "motion-2";
export type GenerationQuality = "standard" | "high";
export type AIPreferences = {
  model: MotionModel;
  duration: typeof durations[number];
  resolution: "1080p";
  ratio: typeof ratios[number];
  frameRate: 30;
  clippingEnabled: boolean;
  motionEnabled: boolean;
  quality: GenerationQuality;
};

export const defaultAIPreferences: AIPreferences = {
  model: "motion-1",
  duration: 10,
  resolution: "1080p",
  ratio: "16:9",
  frameRate: 30,
  clippingEnabled: true,
  motionEnabled: true,
  quality: "high",
};

const storageKey = "studio-ai-preferences";

export function readAIPreferences(): AIPreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || "{}") as Partial<AIPreferences>;
    const legacy = JSON.parse(localStorage.getItem("studio-settings-preferences") || "{}") as { ratio?: string };
    return {
      model: parsed.model === "motion-2" ? "motion-2" : "motion-1",
      duration: durations.includes(parsed.duration as typeof durations[number]) ? parsed.duration as AIPreferences["duration"] : defaultAIPreferences.duration,
      resolution: "1080p",
      ratio: ratios.includes((parsed.ratio || legacy.ratio) as typeof ratios[number]) ? (parsed.ratio || legacy.ratio) as AIPreferences["ratio"] : defaultAIPreferences.ratio,
      frameRate: 30,
      clippingEnabled: typeof parsed.clippingEnabled === "boolean" ? parsed.clippingEnabled : true,
      motionEnabled: typeof parsed.motionEnabled === "boolean" ? parsed.motionEnabled : true,
      quality: parsed.quality === "standard" ? "standard" : "high",
    };
  } catch {
    return defaultAIPreferences;
  }
}

export function saveAIPreferences(preferences: AIPreferences) {
  localStorage.setItem(storageKey, JSON.stringify(preferences));
}
