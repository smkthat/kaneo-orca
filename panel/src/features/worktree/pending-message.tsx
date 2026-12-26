import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Status } from "../../app/controls";
import { copyText } from "../../integration/orca/clipboard";
import { TaskMessagePreview } from "../chat/task-excerpt";

export function PendingTreeMessage({
  text,
  notice,
  onClear,
}: {
  text: string;
  notice: string;
  onClear: () => void;
}) {
  const [feedback, setFeedback] = useState("");
  return (
    <section
      className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3"
      aria-label="Сохранённое поручение"
    >
      <Status>{notice}</Status>
      <TaskMessagePreview message={text} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          onClick={async () => {
            try {
              await copyText(text);
              setFeedback("Поручение скопировано.");
            } catch {
              setFeedback("Выделите и скопируйте текст из предпросмотра вручную.");
            }
          }}
        >
          Скопировать поручение
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClear}>
          Убрать черновик
        </Button>
      </div>
      {feedback && <Status>{feedback}</Status>}
    </section>
  );
}
