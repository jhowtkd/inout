"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { defaultThemeSlug, themes } from "@/astryx-themes";

import { serializeColorModeCookie, type ColorMode } from "./theme-mode";

export type { ColorMode };

interface ThemeModeContextValue {
  mode: ColorMode;
  toggleMode: () => void;
}

const ThemeModeContext = createContext<ThemeModeContextValue>({
  mode: "light",
  toggleMode: () => undefined,
});

export function useThemeMode() {
  return useContext(ThemeModeContext);
}

export const appTheme = themes[defaultThemeSlug];

export function Providers({
  children,
  initialMode = "light",
}: {
  children: ReactNode;
  initialMode?: ColorMode;
}) {
  const [mode, setMode] = useState<ColorMode>(initialMode);
  const toggleMode = () => {
    const next: ColorMode = mode === "light" ? "dark" : "light";
    document.cookie = serializeColorModeCookie(next);
    setMode(next);
  };

  return (
    <ThemeModeContext.Provider value={{ mode, toggleMode }}>
      <Theme theme={appTheme} mode={mode}>
        <LinkProvider component={Link}>{children}</LinkProvider>
      </Theme>
    </ThemeModeContext.Provider>
  );
}
