import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { formatDayKeyCompact, isBusinessDay, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { lastSlotBefore } from "@/agent/schedule";
import { formatTime, formatWeekday } from "./dates";
import { quietState, type AgentRunRead } from "./quietState";

export interface AgentStatusView {
  variant: "neutral" | "error" | "accent" | "success" | "warning";
  /** What the dot says to a screen reader. */
  label: string;
  text: string;
  isPulsing: boolean;
  /** The gap since the last round is the schedule and not a problem. */
  isOffDay: boolean;
}

interface AgentStatusInput {
  /** "loading" while the page itself is on its way. */
  lastRun: AgentRunRead | "loading";
  now: Date;
  /** When `lastRun` was read from the database; lateness is judged against it, not the browser clock. */
  readAt?: Date;
  isActive?: boolean;
}

/**
 * Where the agent stands, from the latest recorded round: when it ran, a failure, or never ran. It says
 * nothing about the worker being up.
 */
export function describeAgentStatus({ lastRun, now, readAt = now, isActive = false }: AgentStatusInput): AgentStatusView {
  const still = { isPulsing: false, isOffDay: false };
  if (lastRun === "loading") return { ...still, variant: "neutral", label: "Carregando", text: "Carregando…" };
  if (lastRun === "failed") {
    return { ...still, variant: "neutral", label: "Estado do agente não carregado", text: "Estado não carregado" };
  }
  if (!lastRun) return { ...still, variant: "neutral", label: "Agente nunca rodou", text: "Nunca rodou" };
  if (lastRun.status === "failed") {
    return { ...still, variant: "error", label: "Última rodada falhou", text: "Última rodada falhou" };
  }
  if (lastRun.status === "running") {
    return { ...still, variant: "accent", label: "Rodada em andamento", text: "Rodando agora", isPulsing: true };
  }
  const when = lastRun.finishedAt ?? lastRun.startedAt;
  // A tab left open past the next slot must not call late a round it simply has not read yet.
  const late = quietState(lastRun, readAt) === "stale";
  const readDay = toAgentDayKey(readAt);
  const day = formatDayKeyCompact(toAgentDayKey(when), toAgentDayKey(now));
  return {
    variant: late ? "warning" : "success",
    label: late ? "Rodada atrasada" : "Última rodada concluída",
    text: `Última rodada: ${formatWeekday(when)} ${day}, ${formatTime(when)}${late ? " · atrasada" : ""}`,
    isPulsing: isActive,
    // On a weekend, or on Monday before the slot.
    isOffDay: !isBusinessDay(readDay) || toAgentDayKey(lastSlotBefore(readAt)) < previousDayKey(readDay),
  };
}

/** The same state drawn. Returns a fragment: the caller lays the dot and the words out. */
export function AgentStatus(input: AgentStatusInput) {
  const { variant, label, text, isPulsing, isOffDay } = describeAgentStatus(input);
  return (
    <>
      <StatusDot variant={variant} label={label} isPulsing={isPulsing} />
      <Text type="supporting" weight="medium">
        {text}
      </Text>
      {isOffDay ? (
        <Text type="supporting" color="secondary">
          Agendada para dias úteis às 8h30
        </Text>
      ) : null}
    </>
  );
}
