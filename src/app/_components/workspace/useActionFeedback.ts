"use client";

import { createElement, createRef, useCallback, type RefObject } from "react";
import { Text, type TextProps } from "@astryxdesign/core/Text";
import { useToast, type ShowToastFn, type ToastDismissFn } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";

type OpenError = {
  attempt: number;
  text: RefObject<HTMLElement | null>;
  dismiss: ToastDismissFn;
};

// A retry can come from another component, even after the original one unmounts.
const errorToasts = new Map<string, OpenError>();
let nextAttempt = 0;

function showError(showToast: ShowToastFn, id: string, attempt: number, body: string) {
  const previous = errorToasts.get(id);
  if (previous && previous.attempt > attempt) return;

  // Astryx overwrites in place. Only remove an off-screen entry so it rejoins at the end.
  if (previous && !previous.text.current) previous.dismiss();

  const text = createRef<HTMLElement>();
  const textProps: TextProps = { ref: text, type: "inherit", color: "inherit", children: body };
  const dismiss = showToast({
    body: createElement(Text, textProps),
    type: "error",
    uniqueID: id,
    onHide: () => {
      if (errorToasts.get(id)?.attempt === attempt) errorToasts.delete(id);
    },
  });
  errorToasts.set(id, { attempt, text, dismiss });
}

/**
 * Runs a server action and reports a failure in an error toast. Field errors are left to the caller, which shows
 * them next to the fields. The action itself refreshes the page, so there is nothing to re-fetch here.
 */
export function useActionFeedback() {
  const showToast = useToast();
  return useCallback(
    async <T>(
      action: Promise<ActionResult<T>>,
      options: {
        /** Retries with the same ID replace the previous error. */
        errorToastId?: string;
        /** Toast shown on success. */
        success?: string;
        /** The caller shows field errors next to its fields: toast only an error that names no field. */
        hasInlineFieldErrors?: boolean;
        /** A field hidden in this form may still need a toast. */
        hiddenFieldNotice?: (errors: Record<string, string>) => string | null;
      } = {},
    ) => {
      const attempt = ++nextAttempt;
      let result: ActionResult<T>;
      try {
        result = await action;
      } catch {
        result = { ok: false, error: "Não foi possível falar com o servidor. Tente de novo.", fieldErrors: {} };
      }
      const { errorToastId } = options;
      if (result.ok) {
        if (errorToastId) {
          const previous = errorToasts.get(errorToastId);
          if (previous && previous.attempt < attempt) {
            // Moving out of a closing dialog can cancel the collapse before Astryx sees transitionend.
            const row = previous.text.current?.closest<HTMLElement>("[data-toast-id]");
            if (row?.closest("dialog")) row.style.transition = "none";
            previous.dismiss();
            errorToasts.delete(errorToastId);
          }
        }
        if (options.success) showToast({ body: options.success });
      } else {
        const body = options.hasInlineFieldErrors && Object.keys(result.fieldErrors).length > 0
          ? options.hiddenFieldNotice?.(result.fieldErrors)
          : result.error;
        if (body) {
          if (errorToastId) showError(showToast, errorToastId, attempt, body);
          else showToast({ body, type: "error" });
        }
      }
      return result;
    },
    [showToast],
  );
}
