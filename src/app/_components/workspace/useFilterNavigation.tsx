import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { workspaceAddress, type WorkspaceFilter, type WorkspaceView } from "@/app/workspace-filter";

interface Request {
  next: WorkspaceFilter;
  view: WorkspaceView;
  mode: "push" | "replace";
}

const HEALTH_TIMEOUT_MS = 1500;

// Next can replace the document if its own request fails. Check before handing it the URL.
// This cannot cover a connection lost after the check.
export function useFilterNavigation(
  view: WorkspaceView,
  currentFilter: WorkspaceFilter,
  onReady: (request: Request) => void,
  onFailure: () => void,
) {
  const showToast = useToast();
  const { taskCode } = currentFilter;
  const [attempt, setAttempt] = useState<(Request & (
    { status: "checking" | "cancelled" } | { status: "failed"; origin: string }
  )) | null>(null);
  const request = attempt?.status === "checking" ? attempt : null;
  const failed = attempt?.status === "failed" ? attempt : null;
  // Only a task may cover the same list. A retry must not restore an old client or view.
  if (failed && failed.origin !== workspaceAddress({ ...currentFilter, taskCode: null }, view)) setAttempt(null);
  const cancel = useCallback(() => {
    // An in-app navigation restarts the debounce against the new address.
    setAttempt((current) => current?.status === "checking" ? null : current);
  }, []);
  useEffect(() => {
    const onHistory = () => setAttempt((current) =>
      current?.status === "checking" ? { ...current, status: "cancelled" } : current,
    );
    window.addEventListener("popstate", onHistory);
    return () => window.removeEventListener("popstate", onHistory);
  }, []);

  const submit = useCallback((next: WorkspaceFilter, view: WorkspaceView, mode: Request["mode"] = "replace") => {
    setAttempt({ next, view, mode, status: "checking" });
  }, []);

  const finish = useEffectEvent((attempt: Request, ok: boolean) => {
    if (request !== attempt) return;
    setAttempt(ok ? null : {
      ...attempt, status: "failed", origin: workspaceAddress({ ...currentFilter, taskCode: null }, view),
    });
    if (ok) onReady(attempt);
    else onFailure();
  });

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      finish(request, false);
    }, HEALTH_TIMEOUT_MS);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (!controller.signal.aborted) finish(request, ok);
    };
    fetch("/api/health", { cache: "no-store", signal: controller.signal }).then(
      (response) => done(response.ok),
      () => done(false),
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);

  useEffect(() => {
    if (!failed) return;
    let active = true;
    const retry = () => {
      if (active) submit({ ...failed.next, taskCode }, view, failed.mode);
    };
    const dismiss = showToast({
      type: "error",
      body: "Não foi possível falar com o servidor. Tente de novo.",
      isAutoHide: false,
      endContent: <Button label="Tentar de novo" size="sm" variant="ghost" onClick={retry} />,
    });
    return () => {
      active = false;
      dismiss();
    };
  }, [failed, showToast, submit, taskCode, view]);

  return { submit, cancel, pending: request?.next, blockedSearch: attempt?.next.search };
}
