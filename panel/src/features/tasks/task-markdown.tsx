import DOMPurify from "dompurify";
import { marked } from "marked";
import { useMemo } from "react";
import { httpUrl } from "../../integration/orca/bridge";

function safeMarkdown(description: string) {
  const parsed = marked.parse(description, { async: false });
  const clean = DOMPurify.sanitize(parsed, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: [
      "img",
      "video",
      "audio",
      "source",
      "picture",
      "form",
      "button",
      "style",
      "iframe",
    ],
    FORBID_ATTR: ["style", "id", "name", "target", "download", "ping", "width"],
  });
  const fragment = document.createElement("div");
  fragment.append(clean);
  for (const input of fragment.querySelectorAll("input")) {
    if (input.type === "checkbox") input.disabled = true;
    else input.remove();
  }
  for (const link of fragment.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.dataset.href = httpUrl(link.getAttribute("href") ?? "");
    link.removeAttribute("href");
    if (link.dataset.href && window.orca?.shell) {
      link.setAttribute("role", "link");
      link.tabIndex = 0;
    }
  }
  return fragment.innerHTML;
}

export function TaskMarkdown({
  content,
  className,
  onOpen,
  label,
}: {
  content: string;
  className: string;
  onOpen: (url: string) => void;
  label?: string;
}) {
  const html = useMemo(() => safeMarkdown(content), [content]);
  return (
    <div
      aria-label={label}
      className={"task-markdown " + className}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const link = event.target instanceof Element ? event.target.closest("a[data-href]") : null;
        if (link instanceof HTMLElement) onOpen(link.dataset.href ?? "");
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLAnchorElement)
          onOpen(event.target.dataset.href ?? "");
      }}
    />
  );
}
