import { useEffect, useRef, useState } from "react";
import type { NavigationOffer } from "../../../../plugin/src/protocol";
import { readNavigation, request } from "./bridge";

/** Only a visible, idle receiver may accept. A lost response must not trigger a retry. */
export function useNavigation(connectionId: string) {
  const [offer, setOffer] = useState<NavigationOffer>();
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!connectionId) {
      setOffer(undefined);
      trigger.current = null;
      return;
    }
    if (offer) return;
    const controller = new AbortController();
    const { signal } = controller;
    const available = () => !signal.aborted && document.visibilityState === "visible";
    async function ready() {
      if (!available()) return;
      try {
        const next = await request("navigationReady", { connectionId }, { signal, timeoutMs: 15000 });
        if (!available() || next?.target.connectionId !== connectionId) return;
        const target = await readNavigation(next.target, signal);
        if (!available()) return;
        const result = await request("navigationAccept", { connectionId, id: next.id }, { signal, timeoutMs: 15000 });
        // Acceptance consumes the offer. Keep it even if the host hid this panel during the reply.
        if (signal.aborted || !result.accepted) return;
        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOffer({ ...next, target });
      } catch {
        // The command reports a manual-open hint. Nothing is queued on the panel.
      }
    }
    const subscription = window.orca?.plugin?.on("navigation.probe", ready);
    document.addEventListener("visibilitychange", ready);
    void ready();
    return () => {
      controller.abort();
      subscription?.dispose();
      document.removeEventListener("visibilitychange", ready);
    };
  }, [connectionId, offer]);

  function close() {
    const previous = trigger.current;
    trigger.current = null;
    setOffer(undefined);
    requestAnimationFrame(() => previous?.focus({ preventScroll: true }));
  }
  return { offer: offer?.target.connectionId === connectionId ? offer : undefined, close };
}
