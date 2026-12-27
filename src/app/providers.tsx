"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { LayerProvider } from "@astryxdesign/core/Layer";
import { LinkProvider } from "@astryxdesign/core/Link";
import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import "@astryxdesign/core/Toast";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";
import { defaultThemeSlug, themes } from "@/astryx-themes";

import { serializeColorModeCookie, type ColorMode } from "./theme-mode";

export type { ColorMode };

// Astryx's Portuguese catalogue has no text for the hint on a field's X, which would show in English.
const messages = { "pt-BR": { ...ptBR, "@astryx.inputClearButton.tooltip": "Limpar" } };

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
      {/* Astryx's own strings (Optional, Select a date, calendar months...) in Portuguese, like the rest of the interface */}
      <InternationalizationProvider locale="pt-BR" messages={messages}>
        <Theme theme={appTheme} mode={mode}>
          <LayerProvider>
            <LinkProvider component={Link}>{children}</LinkProvider>
          </LayerProvider>
        </Theme>
      </InternationalizationProvider>
    </ThemeModeContext.Provider>
  );
}
