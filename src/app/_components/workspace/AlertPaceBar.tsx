"use client";

import { HStack, VStack } from "@astryxdesign/core/Layout";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import type { AgentAlertListItem } from "@/data/types";
import { alertPace } from "./alertPace";

/**
 * Pace bar of a budget alert: month spend over the monthly budget, with the expected mark for the data
 * day and the two legends under the bar. Rendered only when the alert carries the three numbers.
 */
export function AlertPaceBar({ alert }: { alert: Pick<AgentAlertListItem, "metrics" | "dataAsOf" | "severity"> }) {
  const pace = alertPace(alert);
  if (!pace) return null;
  return (
    <VStack gap={1} width="100%">
      <ProgressBar
        className="inout-pace-bar"
        label={pace.label}
        value={pace.spentCents}
        max={pace.budgetCents}
        variant={pace.variant}
        isLabelHidden
        marks={[{ value: pace.expectedCents, label: pace.markLabel }]}
      />
      <HStack hAlign="between" gap={2} wrap="wrap">
        <Text type="supporting" color="secondary">
          {pace.spentLabel}
        </Text>
        <Text type="supporting" color="secondary">
          {pace.expectedLabel}
        </Text>
      </HStack>
    </VStack>
  );
}
