import { formatCentsBRL, formatDayKey } from "@/agent/format";
import type { AgentAlertListItem } from "@/data/types";
import { describeAlertSource } from "./alertSource";
import { formatDayKeyBR, toDayKey } from "./dates";
import { plural } from "./labels";

export interface PresentedAlert {
  title: string;
  summary: string;
  action: string | null;
  /** "Aberto em 14/12/2026 · Resolvido em 18/12/2026" */
  dates: string;
  technical: string[];
}

const TECHNICAL_PREFIX = /^(?:Fonte:|Observação:|Moeda presumida:)/;

function splitDetail(detail: string): { plain: string[]; tech: string[] } {
  const sentences = detail
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const plain: string[] = [];
  const tech: string[] = [];
  for (const sentence of sentences) {
    if (TECHNICAL_PREFIX.test(sentence)) {
      tech.push(sentence);
    } else {
      plain.push(sentence);
    }
  }
  return { plain, tech };
}

function legacySummaryAndAction(detail: string): { summary: string; action: string | null } {
  const { plain } = splitDetail(detail);
  if (plain.length >= 2) {
    return {
      summary: plain.slice(0, -1).join(" "),
      action: plain[plain.length - 1] ?? null,
    };
  }
  if (plain.length === 1) {
    return { summary: plain[0]!, action: null };
  }
  return { summary: detail, action: null };
}

function pushUnique(list: string[], line: string | null | undefined): void {
  const trimmed = line?.trim();
  if (trimmed && !list.includes(trimmed)) {
    list.push(trimmed);
  }
}

/**
 * When the alert was raised and, once resolved, when it was.
 * shortcut: updated_at stands for the resolution time, add a resolved_at column if resolved alerts ever get written to.
 */
function alertDates(alert: Pick<AgentAlertListItem, "state" | "createdAt" | "updatedAt">): string {
  const opened = `Aberto em ${formatDayKeyBR(toDayKey(alert.createdAt))}`;
  return alert.state === "resolved" ? `${opened} · Resolvido em ${formatDayKeyBR(toDayKey(alert.updatedAt))}` : opened;
}

/**
 * Formats an agent alert for fast everyday reading: plain-language title, short summary, immediate
 * next step, and technical diagnostics kept out of the main card unless expanded. A resolved alert reads as
 * history: in the past and with no next step.
 */
export function presentAlert(
  alert: Pick<
    AgentAlertListItem,
    | "agent"
    | "kind"
    | "state"
    | "title"
    | "detail"
    | "metrics"
    | "dataAsOf"
    | "dedupeKey"
    | "createdAt"
    | "updatedAt"
  >,
): PresentedAlert {
  const metrics = alert.metrics ?? {};
  const day = alert.dataAsOf ? formatDayKey(alert.dataAsOf) : null;
  const isResolved = alert.state === "resolved";
  // Details already stored may end a date with two periods ("14 de dez..").
  const detail = alert.detail.trim().replace(/(?<!\.)\.\.(?!\.)/g, ".");

  // A later sync may correct what a resolved alert read, so its numbers belong to its time.
  const spent = isResolved ? "Na época do aviso, o gasto registrado somava" : "Gastou";
  const storedText = () => {
    const stored = legacySummaryAndAction(detail);
    return isResolved ? { ...stored, summary: `Na época do aviso: ${stored.summary}` } : stored;
  };

  let title = alert.title;
  let summary = "";
  let action: string | null = null;

  switch (alert.kind) {
    case "no_spend_active": {
      if (typeof metrics.daysWithoutSpend === "number") {
        const span = plural(metrics.daysWithoutSpend, "dia", "dias");
        title = isResolved ? `Aviso de ${span} sem registro de gasto` : `Conta sem gasto há ${span}`;
        summary = `${isResolved ? `Na época do aviso, não havia registro de gasto por ${span}` : `Sem gasto registrado nos últimos ${span}`}${day ? ` (até ${day})` : ""}.`;
        action = "Confira se as campanhas estão ativas e se a conta não está pausada ou sem saldo.";
      } else {
        if (isResolved) title = "Aviso de conta sem registro de gasto recente";
        ({ summary, action } = storedText());
      }
      break;
    }
    case "overspend_month": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.monthlyBudgetCents === "number" &&
        typeof metrics.overCents === "number"
      ) {
        summary = `${spent} ${formatCentsBRL(metrics.monthTotalCents)} de ${formatCentsBRL(metrics.monthlyBudgetCents)} (${formatCentsBRL(metrics.overCents)} acima${day ? `, até ${day}` : ""}).`;
        action = "Confira as campanhas com maior gasto antes de alterar a verba.";
      } else {
        ({ summary, action } = storedText());
      }
      break;
    }
    case "pace_above": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.expectedCents === "number" &&
        typeof metrics.diffCents === "number"
      ) {
        summary = `${spent} ${formatCentsBRL(metrics.monthTotalCents)}${day ? ` até ${day}` : ""}, ${formatCentsBRL(Math.abs(metrics.diffCents))} acima do esperado (${formatCentsBRL(metrics.expectedCents)}).`;
        action = "Confira o ritmo das campanhas e veja com o responsável se o mês comporta esse gasto.";
      } else {
        ({ summary, action } = storedText());
      }
      break;
    }
    case "pace_below": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.expectedCents === "number" &&
        typeof metrics.diffCents === "number"
      ) {
        summary = `${spent} ${formatCentsBRL(metrics.monthTotalCents)}${day ? ` até ${day}` : ""}, ${formatCentsBRL(Math.abs(metrics.diffCents))} abaixo do esperado (${formatCentsBRL(metrics.expectedCents)}).`;
        action = "Confira se as campanhas estão entregando e se o orçamento não está limitado.";
      } else {
        ({ summary, action } = storedText());
      }
      break;
    }
    case "low_balance": {
      if (isResolved) title = "Saldo podia não cobrir o mês";
      if (
        typeof metrics.balanceCents === "number" &&
        typeof metrics.neededCents === "number" &&
        typeof metrics.remainingDays === "number"
      ) {
        summary = `${isResolved ? "O saldo era" : "Saldo atual"} de ${formatCentsBRL(metrics.balanceCents)}, abaixo dos ${formatCentsBRL(metrics.neededCents)} estimados para os ${plural(metrics.remainingDays, "dia restante", "dias restantes")}${isResolved ? " na época" : ""}.`;
        action = "Confira o saldo no Meta Ads e programe a recarga antes que a entrega pare.";
      } else {
        ({ summary, action } = storedText());
      }
      break;
    }
    case "source_stale": {
      summary = isResolved
        ? "Os dados do dia não tinham chegado, então a conta não foi reavaliada naquela rodada."
        : "Os dados de hoje ainda não chegaram, então a conta não foi reavaliada nesta rodada.";
      action = "Acompanhe a atualização dos dados e avise o responsável se o atraso continuar.";
      break;
    }
    case "source_failed": {
      summary = isResolved
        ? "Não foi possível atualizar os dados desta conta naquela rodada."
        : "Não foi possível atualizar os dados desta conta nesta rodada.";
      action = "Verifique a conexão e as permissões da conta e avise o responsável.";
      break;
    }
    case "collection_failed": {
      if (alert.dedupeKey.endsWith(":source_missing") || alert.title.includes("sem fonte")) {
        summary = isResolved
          ? "Esta conta estava ativa, mas não tinha origem de dados configurada."
          : "Esta conta está ativa, mas ainda não tem origem de dados configurada.";
        action = "Cadastre a origem de dados em Contas de anúncio do cliente ou desative a conta.";
      } else {
        // Without the Nekt key no account is read, and the alert belongs to none of them.
        const isGlobal = alert.dedupeKey.startsWith("config:");
        const failure = `Não foi possível ler os dados ${isGlobal ? "das contas" : "desta conta"}`;
        summary = isResolved
          ? `${failure}; até a resolução, os avisos podiam estar desatualizados.`
          : `${failure} na última rodada; os avisos podem estar desatualizados.`;
        action = `Confira se a integração ${isGlobal ? "das contas" : "da conta"} segue ativa e avise o responsável se o erro repetir.`;
      }
      break;
    }
    case "balance_unknown": {
      summary = isResolved
        ? "Não foi possível conferir o saldo pré-pago desta conta; os avisos de gasto seguiram normais."
        : "Não foi possível conferir o saldo pré-pago desta conta; os avisos de gasto seguem normais.";
      action = "Confira o saldo direto no Meta Ads e programe a recarga se necessário.";
      break;
    }
    case "unsupported_currency": {
      const currency = typeof metrics.currency === "string" ? metrics.currency : "outra moeda";
      summary = `A conta ${isResolved ? "usava" : "usa"} ${currency}, e o Hub compara verbas apenas em reais (BRL).`;
      action = "Acompanhe a conta direto no Meta Ads ou alinhe a moeda com o responsável.";
      break;
    }
    case "run_missed": {
      // The round may have started and failed, or only run late and read every account after the alert.
      if (isResolved) title = "Atraso ou falha na rodada";
      summary = isResolved
        ? "Na época do aviso, não havia confirmação de uma rodada válida no horário previsto; o painel podia estar desatualizado."
        : "A rotina automática do agente não rodou no último horário previsto; o painel pode estar desatualizado.";
      action = "Confira se a rotina automática está ativa e avise o responsável.";
      break;
    }
    default: {
      ({ summary, action } = storedText());
      break;
    }
  }

  if (isResolved) action = null;

  const { plain, tech } = splitDetail(detail);
  const technical: string[] = [];
  // The agent's own "Fonte:" sentence already says what describeAlertSource would.
  const source = describeAlertSource(alert);
  if (source !== "Sem dados" && !tech.some((line) => line.startsWith("Fonte:"))) {
    pushUnique(technical, source);
  }
  for (const line of tech) {
    pushUnique(technical, line);
  }
  if (metrics.currencyAssumed === true && !technical.some((line) => line.includes("Moeda"))) {
    pushUnique(technical, "Moeda presumida: BRL (a conta não informa moeda na fonte).");
  }
  const combinedPlain = [summary, action].filter(Boolean).join(" ").trim();
  const rawDetail = plain.join(" ");
  if (rawDetail && rawDetail !== combinedPlain) {
    pushUnique(technical, rawDetail);
  }
  if (isResolved && technical.length > 0) technical.unshift("Registro da época do aviso, sem atualização depois dele:");

  return { title, summary, action, dates: alertDates(alert), technical };
}
