"use client";

import { Collapsible } from "@astryxdesign/core/Collapsible";
import { VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";

/**
 * Collapsible disclosure keeping technical source, sync timestamps and raw diagnostic text
 * tucked beneath the alert actions until the user chooses to inspect them.
 */
export function AlertTechnicalDetails({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;

  return (
    <Collapsible
      defaultIsOpen={false}
      trigger={
        <Text type="supporting" color="secondary">
          Ver detalhes técnicos
        </Text>
      }
    >
      <VStack gap={1} paddingBlockStart={1}>
        {lines.map((line, index) => (
          <Text key={index} type="supporting" color="secondary">
            {line}
          </Text>
        ))}
      </VStack>
    </Collapsible>
  );
}
