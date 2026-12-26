import { SectionHeader } from "@/components/task/sections/section-header";
import { GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import type { LinkedTree } from "../../../../plugin/src/protocol";
import { Status } from "../../app/controls";
import { request } from "../../integration/orca/bridge";

const labels = {
  available: "Доступно",
  missing: "Нет в списке Orca",
  unknown: "Статус неизвестен",
};

export function LinkedTrees({
  taskId,
  projectId,
  creating,
}: {
  taskId: string;
  projectId: string;
  creating: boolean;
}) {
  const [trees, setTrees] = useState<LinkedTree[] | null>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // The form may have unmounted while the worker was still creating the tree.
    if (creating) return;
    const controller = new AbortController();
    request("linkedTrees", { taskId, projectId }, { signal: controller.signal })
      .then(({ trees }) => {
        if (!controller.signal.aborted) setTrees(trees);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTrees(null);
      });
    return () => controller.abort();
  }, [taskId, projectId, creating, attempt]);

  if (!trees)
    return (
      <Status retry={() => setAttempt((n) => n + 1)}>Не удалось загрузить рабочие деревья.</Status>
    );
  if (!trees.length) return null;
  return (
    <section aria-label="Рабочие деревья">
      <SectionHeader title="Рабочие деревья" />
      <ul className="text-[13px]">
        {trees.map((tree) => (
          <li
            key={JSON.stringify([tree.environment, tree.id])}
            className="flex items-start gap-2 px-2 py-1"
          >
            <GitBranch aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <code>{tree.branch || "Ветка неизвестна"}</code>
              <span className="block text-xs text-muted-foreground">
                {tree.environment === "local" ? "Эта Orca" : tree.environment} ·{" "}
                {labels[tree.status]}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
