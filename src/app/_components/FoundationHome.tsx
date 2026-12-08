"use client";

import { AppShell } from "@astryxdesign/core/AppShell";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Center } from "@astryxdesign/core/Center";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, Layout, LayoutContent, VStack } from "@astryxdesign/core/Layout";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { useThemeMode } from "@/app/providers";

export function FoundationHome() {
  const { mode, toggleMode } = useThemeMode();

  return (
    <AppShell height="fill" variant="elevated">
      <Layout
        height="fill"
        content={
          <LayoutContent padding={6}>
            <Center height="100%">
              <Card maxWidth={560}>
                <VStack gap={4}>
                  <HStack hAlign="between" vAlign="center" gap={3}>
                    <Heading level={1}>Inout</Heading>
                    <Badge variant="purple" label="Conteúdo Martech" />
                  </HStack>
                  <Text color="secondary">
                    Fundação visual em Astryx com o tema Conteúdo Martech configurada e pronta para
                    receber os módulos de Clientes e Tarefas.
                  </Text>
                  <Divider />
                  <HStack hAlign="between" vAlign="center" gap={3}>
                    <HStack gap={1.5} vAlign="center">
                      <StatusDot variant="success" label="Tema ativo" isPulsing />
                      <Text type="supporting" weight="medium">
                        Design system ativo
                      </Text>
                    </HStack>
                    <Button
                      size="md"
                      variant="primary"
                      label={mode === "light" ? "Modo escuro" : "Modo claro"}
                      onClick={toggleMode}
                    />
                  </HStack>
                </VStack>
              </Card>
            </Center>
          </LayoutContent>
        }
      />
    </AppShell>
  );
}
