import { generateBranchName } from "../../../../vendor/kaneo/apps/web/src/components/task/header/branch-name.ts";
import { validRef } from "../../../../plugin/src/git-ref.ts";
import type { ProjectLink, ProjectRef, TaskCard } from "../../../../plugin/src/protocol";
import type { Choice } from "../../app/controls";

export const idToken = "{id}";
export const defaultPattern = "task/" + idToken;

export function resolveLink(
  kaneoId: string,
  projects: ProjectRef[],
  orcaProjects: Choice[],
  links: ProjectLink[],
) {
  const manual = links.find((link) => link.kaneoId === kaneoId);
  if (manual) return manual;
  const name = projects.find((project) => project.id === kaneoId)?.name;
  if (!name || projects.filter((project) => project.name === name).length !== 1) return null;
  const matches = orcaProjects.filter((project) => project.label === name);
  return matches.length === 1 ? { orcaId: matches[0].id, pattern: defaultPattern } : null;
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
