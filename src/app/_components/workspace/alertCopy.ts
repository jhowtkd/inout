import { formatCentsBRL, formatDayKey } from "@/agent/format";
import type { AgentAlertListItem } from "@/data/types";
import { describeAlertSource } from "./alertSource";
import { plural } from "./labels";

export interface PresentedAlert {
  title: string;
  summary: string;
  action: string | null;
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
 * Formats an agent alert for fast everyday reading: plain-language title, short summary, immediate
 * next step, and technical diagnostics kept out of the main card unless expanded.
 */
export function presentAlert(
  alert: Pick<AgentAlertListItem, "agent" | "kind" | "title" | "detail" | "metrics" | "dataAsOf" | "dedupeKey">,
): PresentedAlert {
  const metrics = alert.metrics ?? {};
  const day = alert.dataAsOf ? formatDayKey(alert.dataAsOf) : null;

  let title = alert.title;
  let summary = "";
  let action: string | null = null;

  switch (alert.kind) {
    case "no_spend_active": {
      if (typeof metrics.daysWithoutSpend === "number") {
        const span = plural(metrics.daysWithoutSpend, "dia", "dias");
        title = `Conta sem gasto há ${span}`;
        summary = `Sem gasto registrado nos últimos ${span}${day ? ` (até ${day})` : ""}.`;
        action = "Confira se as campanhas estão ativas e se a conta não está pausada ou sem saldo.";
      } else {
        ({ summary, action } = legacySummaryAndAction(alert.detail));
      }
      break;
    }
    case "overspend_month": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.monthlyBudgetCents === "number" &&
        typeof metrics.overCents === "number"
      ) {
        summary = `Gastou ${formatCentsBRL(metrics.monthTotalCents)} de ${formatCentsBRL(metrics.monthlyBudgetCents)} (${formatCentsBRL(metrics.overCents)} acima${day ? `, até ${day}` : ""}).`;
        action = "Confira as campanhas com maior gasto antes de alterar a verba.";
      } else {
        ({ summary, action } = legacySummaryAndAction(alert.detail));
      }
      break;
    }
    case "pace_above": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.expectedCents === "number" &&
        typeof metrics.diffCents === "number"
      ) {
        summary = `Gastou ${formatCentsBRL(metrics.monthTotalCents)}${day ? ` até ${day}` : ""}, ${formatCentsBRL(Math.abs(metrics.diffCents))} acima do esperado (${formatCentsBRL(metrics.expectedCents)}).`;
        action = "Confira o ritmo das campanhas e veja com o responsável se o mês comporta esse gasto.";
      } else {
        ({ summary, action } = legacySummaryAndAction(alert.detail));
      }
      break;
    }
    case "pace_below": {
      if (
        typeof metrics.monthTotalCents === "number" &&
        typeof metrics.expectedCents === "number" &&
        typeof metrics.diffCents === "number"
      ) {
        summary = `Gastou ${formatCentsBRL(metrics.monthTotalCents)}${day ? ` até ${day}` : ""}, ${formatCentsBRL(Math.abs(metrics.diffCents))} abaixo do esperado (${formatCentsBRL(metrics.expectedCents)}).`;
        action = "Confira se as campanhas estão entregando e se o orçamento não está limitado.";
      } else {
        ({ summary, action } = legacySummaryAndAction(alert.detail));
      }
      break;
    }
    case "low_balance": {
      if (
        typeof metrics.balanceCents === "number" &&
        typeof metrics.neededCents === "number" &&
        typeof metrics.remainingDays === "number"
      ) {
        summary = `Saldo atual de ${formatCentsBRL(metrics.balanceCents)}, abaixo dos ${formatCentsBRL(metrics.neededCents)} estimados para os ${plural(metrics.remainingDays, "dia restante", "dias restantes")}.`;
        action = "Confira o saldo no Meta Ads e programe a recarga antes que a entrega pare.";
      } else {
        ({ summary, action } = legacySummaryAndAction(alert.detail));
      }
      break;
    }
    case "source_stale": {
      summary = "Os dados de hoje ainda não chegaram, então a conta não foi reavaliada nesta rodada.";
      action = "Acompanhe a atualização dos dados e avise o responsável se o atraso continuar.";
      break;
    }
    case "source_failed": {
      summary = "Não foi possível atualizar os dados desta conta nesta rodada.";
      action = "Verifique a conexão e as permissões da conta e avise o responsável.";
      break;
    }
    case "collection_failed": {
      if (alert.dedupeKey.endsWith(":source_missing") || alert.title.includes("sem fonte")) {
        summary = "Esta conta está ativa, mas ainda não tem origem de dados configurada.";
        action = "Cadastre a origem de dados em Contas de anúncio do cliente ou desative a conta.";
      } else {
        summary = "Não foi possível ler os dados desta conta na última rodada; os avisos podem estar desatualizados.";
        action = "Confira se a integração da conta segue ativa e avise o responsável se o erro repetir.";
      }
      break;
    }
    case "balance_unknown": {
      summary = "Não foi possível conferir o saldo pré-pago desta conta; os avisos de gasto seguem normais.";
      action = "Confira o saldo direto no Meta Ads e programe a recarga se necessário.";
      break;
    }
    case "unsupported_currency": {
      const currency = typeof metrics.currency === "string" ? metrics.currency : "outra moeda";
      summary = `A conta usa ${currency}, e o Hub compara verbas apenas em reais (BRL).`;
      action = "Acompanhe a conta direto no Meta Ads ou alinhe a moeda com o responsável.";
      break;
    }
    case "run_missed": {
      summary = "A rotina automática do agente não rodou no último horário previsto; o painel pode estar desatualizado.";
      action = "Confira se a rotina automática está ativa e avise o responsável.";
      break;
    }
    default: {
      ({ summary, action } = legacySummaryAndAction(alert.detail));
      break;
    }
  }

  const technical: string[] = [];
  const source = describeAlertSource(alert);
  if (source !== "Sem dados") {
    pushUnique(technical, source);
  }
  for (const line of splitDetail(alert.detail).tech) {
    pushUnique(technical, line);
  }
  if (metrics.currencyAssumed === true && !technical.some((line) => line.includes("Moeda"))) {
    pushUnique(technical, "Moeda presumida: BRL (a conta não informa moeda na fonte).");
  }
  const combinedPlain = [summary, action].filter(Boolean).join(" ").trim();
  const rawDetail = alert.detail.trim();
  if (rawDetail && rawDetail !== combinedPlain) {
    pushUnique(technical, rawDetail);
  }

  return { title, summary, action, technical };
}
