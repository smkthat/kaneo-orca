import { generateBranchName } from "../../../../vendor/kaneo/apps/web/src/components/task/header/branch-name.ts";
import { validRef } from "../../../../plugin/src/git-ref.ts";
import type { PluginRequestOutput } from "orca";
import type { ChatGroup } from "../../../../plugin/src/chat";
import type { FollowMode, ProjectLink, TaskCard } from "../../../../plugin/src/protocol";
import type { Choice } from "../../app/controls";

export const idToken = "{id}";
const defaultPattern = "task/" + idToken;
export type ProjectCatalog = PluginRequestOutput<"projects">;

/** Only prefill an unambiguous saved pair. An explicit empty selection also blocks fallback. */
export function resolveTarget(
  kaneoId: string,
  links: ProjectLink[],
  choices: Choice[],
  manual?: string,
) {
  if (manual !== undefined) return choices.some((item) => item.id === manual) ? manual : "";
  const matches = links.filter((link) => link.kaneoId === kaneoId);
  if (matches.length !== 1) return "";
  const { orcaId } = matches[0];
  if (
    orcaId === "workspace:unassigned" ||
    links.some((link) => link.orcaId === orcaId && link.kaneoId !== kaneoId)
  ) return "";
  return choices.some((item) => item.id === orcaId) ? orcaId : "";
}

export type ChatSelection = { project: string; chatId: string; manual: boolean };

/** Revalidating a recipient must never move an open draft to another project. */
export function refreshChatTarget(
  kaneoId: string,
  links: ProjectLink[],
  groups: ChatGroup[],
  current?: ChatSelection,
): ChatSelection {
  const project = resolveTarget(kaneoId, links, groups, current?.manual ? current.project : undefined);
  if (current?.project && current.project !== project) {
    return { project: "", chatId: "", manual: true };
  }
  const group = groups.find((item) => item.id === project);
  const chatId = current?.chatId ?? "";
  return {
    project,
    chatId: group?.chats.some((chat) => chat.id === chatId) ? chatId : "",
    manual: current?.manual ?? false,
  };
}

export function projectMode(overrides: Record<string, FollowMode>, projectId: string) {
  return Object.hasOwn(overrides, projectId) ? overrides[projectId] : "inherit";
}

/** Editing a saved pattern still requires an explicit Orca choice. */
export function linkDraft(kaneoId: string, links: ProjectLink[]): ProjectLink {
  const saved = links.find((link) => link.kaneoId === kaneoId);
  return { kaneoId, orcaId: "", pattern: saved?.pattern ?? "" };
}

/** Keep duplicate display names distinguishable when choosing a project by hand. */
export function projectChoices<T extends Choice>(choices: T[]): T[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of choices) {
    if (seen.has(label)) duplicates.add(label);
    seen.add(label);
  }
  return choices.map((item) =>
    duplicates.has(item.label) ? { ...item, label: item.label + " · " + item.id } : item,
  );
}

function branchFor(key: string, pattern: string) {
  const id =
    key
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "kaneo";
  return pattern.replace(idToken, id.slice(0, 160 - (pattern.length - idToken.length)));
}

export function taskBranch(
  task: Pick<TaskCard, "key" | "number" | "title">,
  slug: string,
  { manual, pattern }: { manual?: string; pattern: string },
) {
  if (manual) {
    const branch = branchFor(task.key, manual);
    if (validRef(branch)) return branch;
  }
  const usableTitle = pattern.includes("{title}") && /[a-z0-9]/i.test(task.title);
  if (pattern.includes("{number}") || usableTitle) {
    const branch = generateBranchName(pattern.trim(), slug, task.number, task.title).replace(
      /[-_/]+$/,
      "",
    );
    if (validRef(branch)) return branch;
  }
  return branchFor(task.key, defaultPattern);
}
