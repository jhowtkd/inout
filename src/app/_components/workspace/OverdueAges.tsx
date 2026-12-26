"use client";

import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Grid } from "@astryxdesign/core/Grid";
import { VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import type { OverdueHolder, OverdueSlice, TodayCounts } from "@/data/types";
import { formatCount } from "./labels";

export const AGES = [
  { key: "upToWeek", slice: "ate7", label: "há até 7 dias", column: "até 7 d" },
  { key: "upToMonth", slice: "8a30", label: "de 8 a 30 dias", column: "8–30 d" },
  { key: "older", slice: "mais30", label: "há mais de 30 dias", column: "+30 d" },
] as const;

/** What a click on a number asks to see: an age slice, of one client, of the "Outros" line or of everyone. */
export interface OverdueTarget {
  slice: OverdueSlice;
  clientSlug?: string;
  otherClients?: boolean;
  /** Only what waits on the agency, or on the client. */
  holder?: OverdueHolder;
}

/** The three ages of the overdue tasks, each a card that opens the list it counts. */
export function OverdueAges({
  counts,
  onOpenOverdue,
}: {
  counts: Pick<TodayCounts, (typeof AGES)[number]["key"]>;
  onOpenOverdue: (target: OverdueTarget) => void;
}) {
  return (
    <Grid className="inout-overdue-ages" columns={3} gap={2}>
      {AGES.map((age) => (
        <ClickableCard
          key={age.key}
          padding={3}
          label={`${formatCount(counts[age.key])} ${age.label}: abrir a lista de atrasadas`}
          isDisabled={counts[age.key] === 0}
          onClick={() => onOpenOverdue({ slice: age.slice })}
        >
          {/* The card's button already says the number with its metric; read alone, the number says nothing. */}
          <VStack gap={0.5} aria-hidden="true">
            <Text type="large" weight="semibold" hasTabularNumbers>
              {formatCount(counts[age.key])}
            </Text>
            <Text type="supporting" color="secondary">
              {age.label}
            </Text>
          </VStack>
        </ClickableCard>
      ))}
    </Grid>
  );
}
