// THROWAWAY UI PROTOTYPE
// Três variantes estruturalmente diferentes da tela principal do Inout
// (tarefas + agente preventivo de mídia paga + escalonamento/diretoria),
// alternáveis via ?variant=A|B|C, na rota descartável /prototype.

import "./prototype.css";
import type { VariantKey } from "./_components/data";
import { PrototypeWorkspace } from "./_components/PrototypeWorkspace";

function parseVariant(raw: string | string[] | undefined): VariantKey {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.toUpperCase();
  if (value === "B" || value === "C") return value;
  return "A";
}

export default async function PrototypePage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string | string[] }>;
}) {
  const params = await searchParams;
  return <PrototypeWorkspace initialVariant={parseVariant(params.variant)} />;
}
