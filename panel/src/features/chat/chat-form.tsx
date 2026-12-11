import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatGroup } from "../../../../plugin/src/chat";
import type { ProjectRef, TaskCard } from "../../../../plugin/src/protocol";
import { Field, Picker, Status } from "../../app/controls";
import { describeError, request } from "../../integration/orca/bridge";
import { resolveLink } from "../settings/project-links";

export type TaskActionProps = {
  projectId: string;
  projects: ProjectRef[];
  task: TaskCard;
  onClose: (message?: string) => void;
};

export function ChatForm({ projectId, projects, task, onClose }: TaskActionProps) {
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [project, setProject] = useState("");
  const [chatId, setChatId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("Загружаем чаты Orca…");

  useEffect(() => {
    let active = true;
    Promise.all([request("chats"), request("projectLinks")])
      .then(([{ groups, supported }, { links }]) => {
        if (!active) return;
        if (!supported) {
          setFeedback(
            "Обновите Orca до версии с командой agent send, чтобы отправлять задачи напрямую.",
          );
          return;
        }
        if (!groups.length) {
          setFeedback("Откройте чат агента в Orca и затем снова откройте форму.");
          return;
        }
        const linked = resolveLink(
          projectId,
          projects,
          groups.filter((group) => group.id !== "workspace:unassigned"),
          links,
        );
        setGroups(groups);
        setProject(groups.find((group) => group.id === linked?.orcaId)?.id ?? "");
        setFeedback("");
      })
      .catch((error) => {
        if (active) setFeedback(describeError(error, "Не удалось получить список чатов."));
      });
    return () => {
      active = false;
    };
  }, [projectId, projects]);

  const chats = groups.find((group) => group.id === project)?.chats ?? [];

  return (
    <form
      className="grid gap-3 rounded-lg border p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !chatId || !instruction.trim()) return;
        setBusy(true);
        setFeedback("Отправляем задачу…");
        try {
          await request("sendChat", { projectId, taskId: task.id, chatId, instruction });
          onClose("Orca приняла сообщение.");
        } catch (error) {
          setFeedback(describeError(error, "Не удалось подтвердить отправку."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="font-semibold">Отправить в чат</h3>
      {groups.length > 0 && (
        <>
          <Picker
            label="Проект Orca"
            options={groups}
            value={project}
            disabled={busy}
            placeholder="Выберите проект"
            onChange={(next) => {
              setProject(next);
              setChatId("");
            }}
          />
          <Picker
            label="Чат Orca"
            options={chats}
            value={chatId}
            disabled={busy}
            placeholder={
              !project
                ? "Сначала выберите проект"
                : chats.length
                  ? "Выберите чат"
                  : "Нет открытых чатов"
            }
            onChange={setChatId}
          />
          <Field label="Что сделать по задаче?">
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                maxLength={4000}
                disabled={busy}
                placeholder="Например, предложи план и дождись моего ответа"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
              />
            )}
          </Field>
        </>
      )}
      {feedback && <Status>{feedback}</Status>}
      <div className="flex flex-wrap gap-2">
        {groups.length > 0 && (
          <Button type="submit" disabled={busy || !chatId || !instruction.trim()}>
            Отправить
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => onClose()}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
