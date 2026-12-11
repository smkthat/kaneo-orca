import type { ProjectLink, ProjectRef } from "../../../../plugin/src/protocol";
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
  const matches = orcaProjects.filter((project) => project.label === name);
  return matches.length === 1 ? { orcaId: matches[0].id, pattern: defaultPattern } : null;
}

export function branchFor(key: string, pattern: string) {
  const id =
    key
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "kaneo";
  return pattern.replace(idToken, id.slice(0, 160 - (pattern.length - idToken.length)));
}
