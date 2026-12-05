import { ratioOptions } from "@/lib/studio";
import { readAIPreferences, type MotionModel } from "@/lib/ai-preferences";

export type GeneralPreferences = {
  workspaceName: string;
  language: "en";
  timeZone: string;
  defaultProjectType: "motion" | "clipping";
  defaultModel: MotionModel;
  defaultRatio: string;
  autoSaveProjects: boolean;
  generateThumbnails: boolean;
};

const storageKey = "studio-general-preferences";
const localTimeZone = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
export const defaultGeneralPreferences: GeneralPreferences = {
  workspaceName: "Studio Workspace",
  language: "en",
  timeZone: localTimeZone || "UTC",
  defaultProjectType: "motion",
  defaultModel: "motion-1",
  defaultRatio: "16:9",
  autoSaveProjects: true,
  generateThumbnails: true,
};

export function readGeneralPreferences(): GeneralPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}") as Partial<GeneralPreferences>;
    const aiPreferences = readAIPreferences();
    const fallbackZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const validZones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    const timeZone = typeof saved.timeZone === "string" && (!validZones.length || validZones.includes(saved.timeZone)) ? saved.timeZone : fallbackZone;
    return {
      workspaceName: typeof saved.workspaceName === "string" && saved.workspaceName.trim() ? saved.workspaceName.trim().slice(0, 60) : defaultGeneralPreferences.workspaceName,
      language: "en",
      timeZone,
      defaultProjectType: saved.defaultProjectType === "clipping" ? "clipping" : "motion",
      defaultModel: saved.defaultModel === "motion-1" || saved.defaultModel === "motion-2" ? saved.defaultModel : aiPreferences.model,
      defaultRatio: ratioOptions.some((option) => option.value === saved.defaultRatio) ? saved.defaultRatio! : aiPreferences.ratio,
      autoSaveProjects: typeof saved.autoSaveProjects === "boolean" ? saved.autoSaveProjects : true,
      generateThumbnails: typeof saved.generateThumbnails === "boolean" ? saved.generateThumbnails : true,
    };
  } catch { return defaultGeneralPreferences; }
}

export function saveGeneralPreferences(preferences: GeneralPreferences) {
  localStorage.setItem(storageKey, JSON.stringify(preferences));
}

export function timeZoneOptions(current: string) {
  const common = ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Asia/Dubai", "Asia/Karachi", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"];
  const zones = [...new Set([current, ...common])].filter((zone) => {
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
  });
  return zones.map((zone) => {
    const parts = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date());
    const offset = parts.find((part) => part.type === "timeZoneName")?.value || "GMT";
    const name = zone.replaceAll("_", " ").split("/").at(-1) || zone;
    return { value: zone, label: `(${offset.replace("GMT", "UTC")}) ${name}` };
  }).sort((a, b) => a.value === current ? -1 : b.value === current ? 1 : a.label.localeCompare(b.label));
}
