"use client";

import { createElement, createRef, useCallback, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useToast, type ShowToastFn, type ToastDismissFn } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";

type OpenError = {
  attempt: number;
  marker: RefObject<HTMLSpanElement | null>;
  dismiss: ToastDismissFn;
};

// A retry can come from another component, even after the original one unmounts.
const errorToasts = new Map<string, OpenError>();
let nextAttempt = 0;

function rowOf(error: OpenError) {
  return error.marker.current?.closest<HTMLElement>("[data-toast-id]");
}

function openError(showToast: ShowToastFn, id: string, attempt: number, body: string) {
  // Astryx announces plain text on dispatch, but announces an element again on remount.
  const marker = createRef<HTMLSpanElement>();
  // Render now, so the marker says where the error is even when another failure arrives right after this one.
  const dismiss = flushSync(() =>
    showToast({
      body,
      endContent: createElement("span", { ref: marker, hidden: true }),
      type: "error",
      uniqueID: id,
      onHide: () => {
        const current = errorToasts.get(id);
        if (current?.attempt !== attempt) return;
        // Finish a manual close before a retry can replace the exiting row or move it out of a dialog.
        const row = rowOf(current);
        if (row) row.style.transition = "none";
        errorToasts.delete(id);
      },
    }),
  );
  const error = { attempt, marker, dismiss };
  errorToasts.set(id, error);
  return error;
}

function showError(showToast: ShowToastFn, id: string, attempt: number, body: string) {
  const previous = errorToasts.get(id);
  if (previous && previous.attempt > attempt) return;

  // Astryx overwrites in place. An entry with no row is past the visible five: remove it so it rejoins at the end.
  const wasVisible = Boolean(previous?.marker.current);
  if (previous && !wasVisible) previous.dismiss();
  const error = openError(showToast, id, attempt, body);
  if (!wasVisible) return;

  // Its place may no longer do: another toast rendered along with it can push it out of the five, and the stack has no
  // height limit, so tall rows are cut off above a short screen. Take it out at once and open it again at the end.
  // The two announcements fall in the same frame, where Astryx says the same text only once.
  const row = rowOf(error);
  if (row && row.getBoundingClientRect().top >= 0) return;
  if (row) row.style.transition = "none";
  flushSync(error.dismiss);
  openError(showToast, id, attempt, body);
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
            const row = rowOf(previous);
            if (row?.closest("dialog")) row.style.transition = "none";
            errorToasts.delete(errorToastId);
            previous.dismiss();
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
