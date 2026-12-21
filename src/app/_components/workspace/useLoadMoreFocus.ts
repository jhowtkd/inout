import { useCallback, useEffect, useRef, useState, type Ref } from "react";

const FIRST_FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type PendingFocus<K extends string> = { kind: "row"; firstTaskId: string } | { kind: "retry"; group: K };

/**
 * Keyboard position after a "Carregar mais" batch (UX-23). The button sits below the rows, so a Tab from
 * it skips the batch that just arrived (and loses focus when the last, partial batch unmounts it). On
 * success the focus lands on the first tabbable control of the first new row and the batch size is
 * announced; on failure it lands on the retry control that replaced the button.
 */
export function useLoadMoreFocus<K extends string>() {
  const [announcement, setAnnouncement] = useState("");
  // The pending focus lives in a ref, bumped by a tick state: the effect below only touches the DOM.
  const pendingRef = useRef<PendingFocus<K> | null>(null);
  const [pendingTick, setPendingTick] = useState(0);
  const retryRefs = useRef(new Map<K, HTMLButtonElement>());

  useEffect(() => {
    if (pendingTick === 0) return;
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    if (pending.kind === "retry") {
      retryRefs.current.get(pending.group)?.focus();
    } else {
      const row = Array.from(document.querySelectorAll("[data-task-row-id]")).find(
        (element) => element.getAttribute("data-task-row-id") === pending.firstTaskId,
      );
      row?.querySelector<HTMLElement>(FIRST_FOCUSABLE)?.focus();
      if (row instanceof HTMLElement && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest" });
      }
    }
  }, [pendingTick]);

  const queueFocus = useCallback((pending: PendingFocus<K>) => {
    pendingRef.current = pending;
    setPendingTick((tick) => tick + 1);
  }, []);

  const afterBatchLoaded = useCallback(
    (firstNewId: string | null, count: number) => {
      if (!firstNewId || count === 0) return;
      setAnnouncement(`${count} ${count === 1 ? "tarefa carregada" : "tarefas carregadas"}`);
      queueFocus({ kind: "row", firstTaskId: firstNewId });
    },
    [queueFocus],
  );

  const afterBatchFailed = useCallback(
    (group: K) => {
      setAnnouncement("Não foi possível carregar mais tarefas.");
      queueFocus({ kind: "retry", group });
    },
    [queueFocus],
  );

  // Stable callback per group: a fresh closure per render would make React clear and reset the ref
  // entry at every commit, and an interleaved render could leave the retry button unfocused.
  const retryRefCallbacks = useRef(new Map<K, (element: HTMLButtonElement | null) => void>());
  const retryRefFor = useCallback((group: K): Ref<HTMLButtonElement> => {
    let callback = retryRefCallbacks.current.get(group);
    if (!callback) {
      callback = (element) => {
        if (element) retryRefs.current.set(group, element);
        else retryRefs.current.delete(group);
      };
      retryRefCallbacks.current.set(group, callback);
    }
    return callback;
  }, []);

  const clearLoadMoreFocus = useCallback(() => {
    setAnnouncement("");
    pendingRef.current = null;
  }, []);

  return { announcement, afterBatchLoaded, afterBatchFailed, retryRefFor, clearLoadMoreFocus };
}
