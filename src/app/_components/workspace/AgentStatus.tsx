import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { formatDayKeyCompact, isBusinessDay, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { lastSlotBefore } from "@/agent/schedule";
import type { AgentRun } from "@/data/types";
import { formatTime, formatWeekday } from "./dates";
import { quietState } from "./quietState";

/**
 * Where the agent stands, from the latest recorded round: when it ran, a failure, or never ran. It says
 * nothing about the worker being up. Returns a fragment: the caller lays the dot and the words out.
 */
export function AgentStatus({ lastRun, now, readAt = now, isActive = false }: {
  lastRun: AgentRun | null;
  now: Date;
  /** When `lastRun` was read from the database; lateness is judged against it, not the browser clock. */
  readAt?: Date;
  isActive?: boolean;
}) {
  if (!lastRun) {
    return (
      <>
        <StatusDot variant="neutral" label="Agente nunca rodou" />
        <Text type="supporting" weight="medium">
          Nunca rodou
        </Text>
      </>
    );
  }
  if (lastRun.status === "failed") {
    return (
      <>
        <StatusDot variant="error" label="Última rodada falhou" />
        <Text type="supporting" weight="medium">
          Última rodada falhou
        </Text>
      </>
    );
  }
  if (lastRun.status === "running") {
    return (
      <>
        <StatusDot variant="accent" label="Rodada em andamento" isPulsing />
        <Text type="supporting" weight="medium">
          Rodando agora
        </Text>
      </>
    );
  }
  const when = lastRun.finishedAt ?? lastRun.startedAt;
  const today = toAgentDayKey(now);
  // A tab left open past the next slot must not call late a round it simply has not read yet.
  const late = quietState(lastRun, readAt) === "stale";
  const readDay = toAgentDayKey(readAt);
  // On a weekend, or on Monday before the slot, the gap is the schedule and not a problem.
  const offDays = !isBusinessDay(readDay) || toAgentDayKey(lastSlotBefore(readAt)) < previousDayKey(readDay);
  return (
    <>
      <StatusDot
        variant={late ? "warning" : "success"}
        label={late ? "Rodada atrasada" : "Última rodada concluída"}
        isPulsing={isActive}
      />
      <Text type="supporting" weight="medium">
        {`Última rodada: ${formatWeekday(when)} ${formatDayKeyCompact(toAgentDayKey(when), today)}, ${formatTime(when)}${late ? " · atrasada" : ""}`}
      </Text>
      {offDays ? (
        <Text type="supporting" color="secondary">
          Agendada para dias úteis às 8h30
        </Text>
      ) : null}
    </>
  );
}
