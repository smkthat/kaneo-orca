import type { PluginRequests } from "orca";
import type { PluginRequestArgs } from "orca";
import type { NavigationTarget } from "../../../../plugin/src/protocol";

export function request<K extends keyof PluginRequests>(name: K, ...args: PluginRequestArgs<K>) {
  const bridge = window.orca?.plugin;
  if (!bridge) return Promise.reject<never>(new Error("Панель нужно открыть в Orca Desktop."));
  return bridge.request(name, ...args);
}

export function describeError(error: unknown, fallback: string) {
  return typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim()
    ? error.message
    : fallback;
}

export function httpUrl(value: string) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}

/** Complete a single revision before displaying or acknowledging a list. */
export async function readNavigation(first: NavigationTarget, signal: AbortSignal) {
  if (!first.cursor) return first;
  const { connectionId, focus, revision } = first;
  const entries = [...first.entries];
  const seen = new Set<string>();
  let page = first;
  while (page.cursor) {
    signal.throwIfAborted();
    if (seen.has(page.cursor) || seen.size >= 15) throw new Error("Проверьте список связей.");
    seen.add(page.cursor);
    page = await request("navigationPage", { connectionId, focus, revision, cursor: page.cursor }, { signal });
    if (page.connectionId !== connectionId || page.focus !== focus || page.revision !== revision)
      throw new Error("Связи изменились. Откройте список заново.");
    entries.push(...page.entries);
  }
  signal.throwIfAborted();
  return { ...first, entries, cursor: undefined };
}
