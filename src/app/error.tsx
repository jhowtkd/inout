"use client";

import { useEffect } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";

// Shown when the page cannot load, usually because the database is unreachable
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error("workspace failed to load:", error instanceof Error ? ((error as Error & { digest?: string }).digest ?? error.message) : error);
  }, [error]);

  return (
    <AppShell height="fill" variant="elevated">
      <Layout
        height="fill"
        content={
          <LayoutContent padding={6}>
            <Center height="100%">
              <EmptyState
                title="Não foi possível carregar as tarefas"
                description="O banco de dados pode estar fora do ar. Tente de novo em instantes."
                actions={<Button variant="primary" label="Tentar de novo" onClick={retry} />}
              />
            </Center>
          </LayoutContent>
        }
      />
    </AppShell>
  );
}
