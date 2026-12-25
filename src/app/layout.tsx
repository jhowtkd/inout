import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { COLOR_MODE_COOKIE, parseColorMode } from "./theme-mode";

export const metadata: Metadata = {
  title: "Inout",
  description: "Gerenciador de tarefas para times de agência",
};

// Edge to edge, so env(safe-area-inset-*) tells the dock how much the device takes from the foot (frame.css).
export const viewport: Viewport = { viewportFit: "cover" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const initialMode = parseColorMode(cookieStore.get(COLOR_MODE_COOKIE)?.value);

  return (
    <html lang="pt-BR" data-theme={initialMode}>
      <body>
        <Providers initialMode={initialMode}>{children}</Providers>
      </body>
    </html>
  );
}
