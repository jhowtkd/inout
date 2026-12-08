"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { conteudoMartechTheme } from "@/themes/conteudo-martech/conteudo-martech";
import "@/themes/conteudo-martech/conteudo-martech.css";

export type ColorMode = "light" | "dark";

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

export { conteudoMartechTheme };

export function Providers({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ColorMode>("light");
  const toggleMode = () => setMode((prev) => (prev === "light" ? "dark" : "light"));

  return (
    <ThemeModeContext.Provider value={{ mode, toggleMode }}>
      <Theme theme={conteudoMartechTheme} mode={mode}>
        <LinkProvider component={Link}>{children}</LinkProvider>
      </Theme>
    </ThemeModeContext.Provider>
  );
}
