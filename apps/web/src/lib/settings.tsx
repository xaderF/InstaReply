import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";

/** Display preferences, kept in this browser only. */

export type Theme = "light" | "dark" | "system";
export type Settings = { theme: Theme; fontScale: number };

export const DEFAULT_SETTINGS: Settings = { theme: "system", fontScale: 100 };
export const FONT_SCALE_MIN = 85;
export const FONT_SCALE_MAX = 130;
const STORAGE_KEY = "instareply.settings.v3";

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "null"
    ) as Partial<Settings> | null;
    const theme: Theme =
      saved?.theme === "light" || saved?.theme === "dark" ? saved.theme : DEFAULT_SETTINGS.theme;
    const fontScale = Math.min(
      FONT_SCALE_MAX,
      Math.max(FONT_SCALE_MIN, Number(saved?.fontScale) || DEFAULT_SETTINGS.fontScale)
    );
    return { theme, fontScale };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

type SettingsContextValue = {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  reset: () => void;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Storage can be unavailable (private mode); the settings still apply for this visit.
    }
    const root = document.documentElement;
    // "system" leaves data-theme unset, so the CSS follows prefers-color-scheme.
    if (settings.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", settings.theme);
    root.style.setProperty("--font-scale", String(settings.fontScale / 100));
  }, [settings]);

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      update: (patch) => setSettings((current) => ({ ...current, ...patch })),
      reset: () => setSettings(DEFAULT_SETTINGS)
    }),
    [settings]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useSettings must be used inside <SettingsProvider>");
  return value;
}
