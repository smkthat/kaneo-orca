import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatGroup } from "../../../../plugin/src/chat";
import type { TaskCard } from "../../../../plugin/src/protocol";
import { taskMessage } from "../../../../plugin/src/task-message";
import { Field, Picker, Status } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";
import {
  projectChoices,
  refreshChatTarget,
  type ChatSelection,
  type ProjectCatalog,
} from "../settings/project-links";
import { useTaskDraft } from "./task-drafts";
import { TaskExcerpt, TaskMessagePreview } from "./task-excerpt";

export type TaskActionProps = {
  connectionId: string;
  draftScope: string;
  projectId: string;
  catalog: ProjectCatalog;
  task: TaskCard;
  onClose: (message?: string) => void;
};

export function ChatForm({ connectionId, draftScope, projectId, task, onClose }: TaskActionProps) {
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [target, setTarget] = useState<ChatSelection>();
  const [missingLink, setMissingLink] = useState(false);
  const {
    instruction,
    excerpt,
    setInstruction,
    setExcerpt,
    busy,
    beginSubmit,
    clear,
    unconfirmed,
    acknowledge,
  } = useTaskDraft(draftScope, projectId, task.id, "chat");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState("Загружаем чаты Orca…");

  useEffect(() => {
    let active = true;
    Promise.all([request("chats", undefined, { timeoutMs: 110000 }), request("projectLinks")])
      .then(([{ groups: loaded, supported }, { links }]) => {
        if (!active) return;
        if (!supported) {
          setGroups([]);
          setTarget((current) => current && { project: "", chatId: "", manual: true });
          setFeedback(
            "Обновите Orca до версии с командой agent send, чтобы отправлять задачи напрямую.",
          );
          return;
        }
        const available = projectChoices(loaded.filter((group) => group.chats.length > 0));
        setGroups(available);
        setTarget((current) => refreshChatTarget(projectId, links, available, current));
        if (!available.length) {
          setFeedback("Откройте локальный чат агента в Orca и нажмите «Обновить чаты».");
          return;
        }
        const linked = links.find((link) => link.kaneoId === projectId);
        setMissingLink(!!linked && !available.some((group) => group.id === linked.orcaId));
        setFeedback("");
      })
      .catch((error) => {
        if (!active) return;
        setGroups([]);
        setFeedback(describeError(error, "Не удалось получить список чатов."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, attempt]);

  const project = groups.find((group) => group.id === target?.project);
  const selectedChat = project?.chats.find((chat) => chat.id === target?.chatId);
  const tooLong = instruction.length > 4000;
  const staleExcerpt = excerpt && !task.description?.replace(/\r\n?/g, "\n").includes(excerpt);
  const canSend =
    !busy && !unconfirmed && !loading && !tooLong && !staleExcerpt && Boolean(instruction.trim());

  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!canSend || !project || !selectedChat) return;
        const finish = beginSubmit();
        if (!finish) return;
        setFeedback("");
        try {
          const result = await request(
            "sendChat",
            {
              connectionId,
              projectId,
              taskId: task.id,
              orcaProjectId: project.id,
              chatId: selectedChat.id,
              expectedKey: task.key,
              expectedUrl: task.url,
              instruction,
              excerpt,
            },
            { timeoutMs: 110000 },
          );
          if ("unconfirmed" in result) {
            finish(false, result.message);
            return;
          }
          if (result.accepted !== true) {
            finish(false, "Проверьте чат перед повторной отправкой.");
            return;
          }
          finish(true);
          onClose(
            result.queued ? "Orca поставила сообщение в очередь." : "Orca приняла сообщение.",
          );
        } catch (error) {
          const message = describeError(error, "Проверьте чат перед повторной отправкой.");
          if (/timeout|timed out|истекло|превышено время/i.test(message)) {
            finish(false, "Время ожидания истекло. Проверьте чат перед повторной отправкой.");
          } else {
            finish(false);
            setFeedback(message);
          }
        }
      }}
    >
      <h3 className="font-semibold">Отправить в чат</h3>
      {groups.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-3 @min-[26rem]/task-detail:grid-cols-2">
          <Picker
            label="Проект Orca"
            options={groups}
            value={target?.project ?? ""}
            disabled={busy || loading}
            placeholder="Выберите проект"
            onChange={(project) => setTarget({ project, chatId: "", manual: true })}
          />
          <Picker
            label="Чат Orca"
            options={project?.chats}
            value={target?.chatId ?? ""}
            disabled={busy || loading}
            placeholder={project ? "Выберите чат" : "Сначала выберите проект"}
            onChange={(chatId) => target && setTarget({ ...target, chatId })}
          />
        </div>
      )}
      {!loading && groups.length > 0 && !project && (target?.manual || missingLink) && (
        <Status>
          {target?.manual
            ? "Выбранный проект недоступен или привязка изменилась. Выберите проект заново."
            : "Нет доступных чатов привязанного проекта. Выберите проект вручную."}
        </Status>
      )}
      <Field label="Что сделать по задаче?">
        {(id) => (
          <Textarea
            id={id}
            name="instruction"
            className="min-w-0 [&_textarea]:max-h-48 [&_textarea]:min-w-0"
            required
            rows={3}
            aria-invalid={tooLong}
            disabled={busy}
            placeholder="Например, предложи план и дождись моего ответа"
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
          />
        )}
      </Field>
      {tooLong && (
        <Status>Сократите поручение до 4000 символов. Сейчас {instruction.length}.</Status>
      )}
      <TaskExcerpt task={task} value={excerpt} onChange={setExcerpt} disabled={busy} />
      {!tooLong && <TaskMessagePreview message={taskMessage(task, instruction, excerpt)} />}
      {project && selectedChat && (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Локальный чат · {project.label} / {selectedChat.label}
        </p>
      )}
      {unconfirmed && (
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <Status>{unconfirmed}</Status>
          <Button type="button" variant="outline" onClick={acknowledge}>
            Я проверил чат
          </Button>
        </div>
      )}
      {(busy || feedback) && <Status>{busy ? "Отправляем сообщение…" : feedback}</Status>}
      <div className="flex flex-wrap gap-2">
        {groups.length > 0 && (
          <Button type="submit" loading={busy} disabled={!canSend || !selectedChat}>
            Отправить
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy || loading}
          onClick={() => {
            setLoading(true);
            setFeedback("Загружаем чаты Orca…");
            setAttempt((value) => value + 1);
          }}
        >
          Обновить чаты
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            clear();
            onClose();
          }}
        >
          Отмена
        </Button>
      </div>
    </form>
  );
}
