"use client";

import { useCallback } from "react";
import { useToast } from "@astryxdesign/core/Toast";
import type { ActionResult } from "@/app/action-result";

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
        /** Retries with the same ID replace the previous error in place (Astryx defaults to overwrite). */
        errorToastId?: string;
        /** Toast shown on success. */
        success?: string;
        /** The caller shows field errors next to its fields: toast only an error that names no field. */
        hasInlineFieldErrors?: boolean;
      } = {},
    ) => {
      let result: ActionResult<T>;
      try {
        result = await action;
      } catch {
        result = { ok: false, error: "Não foi possível falar com o servidor. Tente de novo.", fieldErrors: {} };
      }
      if (!result.ok && !(options.hasInlineFieldErrors && Object.keys(result.fieldErrors).length > 0)) {
        showToast({ body: result.error, type: "error", uniqueID: options.errorToastId });
      }
      if (result.ok && options.success) showToast({ body: options.success });
      return result;
    },
    [showToast],
  );
}
