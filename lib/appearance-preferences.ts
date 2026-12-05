export type AppearanceTheme = "light" | "dark" | "system";
export type AppearanceDensity = "compact" | "standard" | "spacious";
export type AppearanceAccent = "purple" | "blue" | "cyan" | "green" | "yellow" | "orange" | "pink";

export type AppearancePreferences = {
  theme: AppearanceTheme;
  density: AppearanceDensity;
  accent: AppearanceAccent;
};

export const defaultAppearance: AppearancePreferences = {
  theme: "dark",
  density: "standard",
  accent: "purple",
};

const storageKey = "studio-appearance-preferences";

export function readAppearancePreferences(): AppearancePreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || localStorage.getItem("studio-settings-preferences") || "{}") as Partial<AppearancePreferences>;
    return {
      theme: ["light", "dark", "system"].includes(parsed.theme || "") ? parsed.theme as AppearanceTheme : defaultAppearance.theme,
      density: ["compact", "standard", "spacious"].includes(parsed.density || "") ? parsed.density as AppearanceDensity : defaultAppearance.density,
      accent: ["purple", "blue", "cyan", "green", "yellow", "orange", "pink"].includes(parsed.accent || "") ? parsed.accent as AppearanceAccent : defaultAppearance.accent,
    };
  } catch {
    return defaultAppearance;
  }
}

export function saveAppearancePreferences(preferences: AppearancePreferences) {
  localStorage.setItem(storageKey, JSON.stringify(preferences));
}

export function applyAppearancePreferences(preferences: AppearancePreferences) {
  const root = document.documentElement;
  root.dataset.studioTheme = preferences.theme;
  root.dataset.studioDensity = preferences.density;
  root.dataset.studioAccent = preferences.accent;
}
