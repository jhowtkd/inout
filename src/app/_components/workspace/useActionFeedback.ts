"use client";

import { useCallback } from "react";
import { useToast, type ToastDismissFn } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";

// A retry can come from another component, even after the original one unmounts.
const errorToasts = new Map<string, { attempt: number; dismiss: ToastDismissFn }>();
let nextAttempt = 0;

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
          // Astryx overwrites in place, even outside the five visible rows.
          if (errorToastId) errorToasts.get(errorToastId)?.dismiss();
          const dismiss = showToast({ body, type: "error", uniqueID: errorToastId });
          if (errorToastId) errorToasts.set(errorToastId, { attempt, dismiss });
        }
      }
      return result;
    },
    [showToast],
  );
}
