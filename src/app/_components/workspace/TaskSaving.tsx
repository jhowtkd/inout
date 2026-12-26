"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { resolveConflict, retryField } from "./taskAutosave";
import {
  findSession,
  saveSummary,
  subscribeSessions,
  type EditorSession,
  type TaskEditorField,
} from "./taskEditorState";
import { useIsCompact } from "./useViewport";

/** What the field says while its value is on screen and not on the server. */
export function fieldMessage(session: EditorSession, field: TaskEditorField, describe: (value: string | null) => string) {
  const note = session.state.notes[field];
  if (!note) return undefined;
  if (note.kind === "invalid") return note.message;
  if (note.kind === "failed") return `${note.message} O que você colocou aqui ainda não foi gravado.`;
  return `Este campo mudou em outro lugar para ${describe(session.currentOf(field))}. O seu ainda não foi gravado.`;
}

/** "Salvando…" and "Salvo" of one field, for the eye: the screen reader hears "salvo" once, from the editor. */
export function SaveMark({ session, field }: { session: EditorSession; field: TaskEditorField }) {
  const { pending, touched, lastSaved } = session.state;
  const mark = pending.has(field) ? "Salvando…" : lastSaved === field && !touched.has(field) ? "Salvo" : null;
  if (!mark) return null;
  return (
    <Text type="supporting" color="secondary" className="inout-save-mark" aria-hidden="true">
      {mark}
    </Text>
  );
}

/** One field that saves by itself: its mark in the corner of the label, and the way out under it when it did not go. */
export function SavedField({
  session,
  field,
  label,
  hasMark = true,
  children,
}: {
  session: EditorSession;
  field: TaskEditorField;
  label: string;
  /** False when the field shows its mark somewhere else. */
  hasMark?: boolean;
  children: ReactNode;
}) {
  const size = useIsCompact() ? "lg" : "sm";
  const note = session.state.notes[field];
  return (
    <VStack gap={2} className="inout-saved-field" data-task-field={field}>
      {children}
      {hasMark ? <SaveMark session={session} field={field} /> : null}
      {note?.kind === "failed" ? (
        <HStack>
          <Button
            size={size}
            variant="secondary"
            label="Tentar de novo"
            aria-label={`Tentar de novo: ${label}`}
            onClick={() => retryField(session, field)}
          />
        </HStack>
      ) : null}
      {note?.kind === "conflict" ? (
        <HStack gap={2} wrap="wrap">
          <Button
            size={size}
            variant="secondary"
            label="Gravar o meu"
            aria-label={`Gravar o meu: ${label}`}
            onClick={() => resolveConflict(session, field, "mine")}
          />
          <Button
            size={size}
            variant="ghost"
            label="Ficar com o atual"
            aria-label={`Ficar com o atual: ${label}`}
            onClick={() => resolveConflict(session, field, "current")}
          />
        </HStack>
      ) : null}
    </VStack>
  );
}

/** The whole task in one word, beside its actions. Nothing is said between typing and saving. */
export function SaveState({ sessionKey }: { sessionKey: string }) {
  const summary = useSyncExternalStore(
    subscribeSessions,
    () => {
      const session = findSession(sessionKey);
      return session ? saveSummary(session.state) : "saved";
    },
    () => "saved" as const,
  );
  if (summary === "editing") return null;
  return (
    <HStack gap={1} vAlign="center" className="inout-save-state">
      {summary === "saved" ? <Icon icon="check" size="sm" color="secondary" /> : null}
      <Text color="secondary">
        {summary === "saved" ? "Salvo" : summary === "saving" ? "Salvando…" : "Não salvo"}
      </Text>
    </HStack>
  );
}
