"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { VariantKey, VariantMeta } from "./data";

interface PrototypeSwitcherProps {
  variants: VariantMeta[];
  current: VariantKey;
  onSelect: (next: VariantKey) => void;
  summary: string;
}

export function PrototypeSwitcher({
  variants,
  current,
  onSelect,
  summary,
}: PrototypeSwitcherProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const go = (delta: number) => {
    const idx = variants.findIndex((v) => v.key === current);
    const next = variants[(idx + delta + variants.length) % variants.length];
    onSelect(next.key);
    const params = new URLSearchParams(searchParams.toString());
    params.set("variant", next.key);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        go(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        go(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (process.env.NODE_ENV === "production") return null;

  const active = variants.find((v) => v.key === current) ?? variants[0];

  return (
    <div className="proto-switcher" role="region" aria-label="Alternador de variante do protótipo">
      <button type="button" onClick={() => go(-1)} aria-label="Variante anterior">
        ←
      </button>
      <span>
        <strong>{active.key}</strong> ({active.name}) · {summary}
      </span>
      <button type="button" onClick={() => go(1)} aria-label="Próxima variante">
        →
      </button>
    </div>
  );
}
