import { request } from "./bridge";

// В некоторых версиях Orca панель не получает доступ к navigator.clipboard.
function copySelection(text: string) {
  const active = document.activeElement;
  const field = document.createElement("textarea");
  field.readOnly = true;
  field.className = "sr-only";
  field.value = text;
  document.body.append(field);
  try {
    field.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  }
}

export async function copyText(text: string, link?: { projectId: string; taskId: string }) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (copySelection(text)) return;
    if (link) await request("copyLink", link);
    else await request("copyText", { text });
  }
}
