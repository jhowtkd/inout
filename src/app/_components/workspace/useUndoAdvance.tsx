"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Layout";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Text } from "@astryxdesign/core/Text";
import { useToast, type ToastDismissFn } from "@astryxdesign/core/Toast";
import { revertTaskStatusAction } from "@/app/actions";
import type { TaskStatus } from "@/data/types";
import { STATUS_LABELS } from "./labels";
import { useActionFeedback } from "./useActionFeedback";
import { useIsCompact } from "./useViewport";

/** How long the undo toast lives (4,2 s in the prototype); the server accepts the undo for 10 s. */
export const UNDO_TOAST_DURATION_MS = 4200;
const UNDO_TICK_MS = 100;

/**
 * The body of the undo toast: what changed plus the bar that shows the time left before the toast
 * leaves. The bar is driven by the same duration as the toast auto-hide, so the remaining time is
 * visible instead of only implied.
 */
function UndoCountdown({
  code,
  to,
  duration,
}: {
  code: string;
  to: TaskStatus;
  duration: number;
}) {
  const [remaining, setRemaining] = useState(duration);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setRemaining(Math.max(0, duration - (Date.now() - startedAt)));
    }, UNDO_TICK_MS);
    return () => window.clearInterval(timer);
  }, [duration]);

  return (
    <VStack gap={1}>
      <Text>{`${code} → ${STATUS_LABELS[to]}`}</Text>
      <ProgressBar
        label="Tempo restante para desfazer"
        value={remaining}
        max={duration}
        isLabelHidden
        variant="accent"
      />
    </VStack>
  );
}

function UndoButton({ onUndo }: { onUndo: () => Promise<void> }) {
  const [isUndoing, setIsUndoing] = useState(false);
  // Four seconds to hit it: a finger gets the 44 px target.
  const isCompact = useIsCompact();
  return (
    <Button
      label="Desfazer"
      variant="secondary"
      size={isCompact ? "lg" : "sm"}
      isLoading={isUndoing}
      onClick={() => {
        if (isUndoing) return;
        setIsUndoing(true);
        void onUndo().finally(() => setIsUndoing(false));
      }}
    />
  );
}

let undoRunSequence = 0;

/**
 * Shows the floating "Desfazer" toast after a task advances. Clicking it calls the revert action; a
 * refusal (expired window, another person's advance) arrives as the action's clear error message and
 * closes the toast. The server is the authority: the toast lasts less than the 10-second server window.
 */
export function useUndoAdvance() {
  const showToast = useToast();
  const runAction = useActionFeedback();

  return useCallback(
    (task: { id: string; code: string }, previous: TaskStatus, next: TaskStatus) => {
      const runId = ++undoRunSequence;
      const dismissRef: { current: ToastDismissFn | null } = { current: null };
      const onUndo = async () => {
        let result;
        try {
          result = await runAction(revertTaskStatusAction(task.id), {
            errorToastId: `task:undo:${task.id}`,
          });
        } catch {
          return;
        }
        dismissRef.current?.();
        if (result.ok) {
          showToast({ body: `Avanço desfeito: ${task.code} voltou para ${STATUS_LABELS[previous]}.` });
        }
      };
      const dismiss = showToast({
        body: <UndoCountdown key={runId} code={task.code} to={next} duration={UNDO_TOAST_DURATION_MS} />,
        endContent: <UndoButton onUndo={onUndo} />,
        autoHideDuration: UNDO_TOAST_DURATION_MS,
        isAutoHide: true,
        uniqueID: `task:undo:${task.id}`,
      });
      dismissRef.current = dismiss;
    },
    [showToast, runAction],
  );
}
