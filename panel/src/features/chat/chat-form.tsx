import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatGroup } from "../../../../plugin/src/chat";
import type { TaskCard } from "../../../../plugin/src/protocol";
import { taskMessage } from "../../../../plugin/src/task-message";
import { Field, Picker, Status } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";
import { resolveLink, type ProjectCatalog } from "../settings/project-links";
import { useTaskDraft } from "./task-drafts";
import { TaskExcerpt, TaskMessagePreview } from "./task-excerpt";

export type TaskActionProps = {
  draftScope: string;
  projectId: string;
  catalog: ProjectCatalog;
  task: TaskCard;
  onClose: (message?: string) => void;
};

export function ChatForm({ draftScope, projectId, catalog, task, onClose }: TaskActionProps) {
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [target, setTarget] = useState({ project: "", chatId: "" });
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
          setTarget({ project: "", chatId: "" });
          setFeedback(
            "Обновите Orca до версии с командой agent send, чтобы отправлять задачи напрямую.",
          );
          return;
        }
        const available = loaded.filter((group) => group.chats.length > 0);
        setGroups(available);
        if (!available.length) {
          setTarget({ project: "", chatId: "" });
          setFeedback("Откройте локальный чат агента в Orca и нажмите «Обновить чаты».");
          return;
        }
        const linked = resolveLink(
          projectId,
          catalog,
          loaded.filter((group) => group.id !== "workspace:unassigned"),
          links,
        );
        setTarget((current) => {
          const previous = available.find((group) => group.id === current.project);
          const project = previous ?? available.find((group) => group.id === linked?.orcaId);
          return {
            project: project?.id ?? "",
            chatId: previous?.chats.some((chat) => chat.id === current.chatId)
              ? current.chatId
              : "",
          };
        });
        setFeedback("");
      })
      .catch((error) => {
        if (!active) return;
        setGroups([]);
        setTarget({ project: "", chatId: "" });
        setFeedback(describeError(error, "Не удалось получить список чатов."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId, catalog, attempt]);

  const project = groups.find((group) => group.id === target.project);
  const selectedChat = project?.chats.find((chat) => chat.id === target.chatId);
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
            value={target.project}
            disabled={busy || loading}
            placeholder="Выберите проект"
            onChange={(project) => setTarget({ project, chatId: "" })}
          />
          <Picker
            label="Чат Orca"
            options={project?.chats}
            value={target.chatId}
            disabled={busy || loading}
            placeholder={project ? "Выберите чат" : "Сначала выберите проект"}
            onChange={(chatId) => setTarget({ ...target, chatId })}
          />
        </div>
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
