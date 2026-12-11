import type { PluginRequests } from "orca";
import type { PluginRequestArgs } from "orca";
import type {} from "../../../../plugin/src/protocol";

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
