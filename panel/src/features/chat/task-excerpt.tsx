import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { TaskCard } from "../../../../plugin/src/protocol";
import { Field, Status } from "../../app/controls";

export function TaskExcerpt({
  task,
  value,
  onChange,
  disabled,
}: {
  task: Pick<TaskCard, "description">;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const source = useRef<HTMLTextAreaElement>(null);
  const panel = useId();
  const tooLong = selection.length > 4000;
  const description = task.description?.replace(/\r\n?/g, "\n") ?? "";

  useEffect(() => {
    if (open) source.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setSelection("");
    trigger.current?.focus();
  }

  if (!description.trim() && !value) return null;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex flex-wrap gap-1">
        {description.trim() && (
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled}
            aria-expanded={open}
            aria-controls={open ? panel : undefined}
            onClick={() => (open ? close() : setOpen(true))}
          >
            {open ? "Скрыть описание" : value ? "Заменить фрагмент" : "Выбрать фрагмент"}
          </Button>
        )}
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => {
              onChange("");
              close();
            }}
          >
            Убрать фрагмент
          </Button>
        )}
      </div>
      {value && !description.includes(value) && (
        <Status>Описание изменилось. Уберите фрагмент или выберите его заново.</Status>
      )}
      {open && (
        <div id={panel} className="grid min-w-0 grid-cols-1 gap-2">
          <Field label="Выделите часть описания">
            {(id) => (
              <Textarea
                ref={source}
                id={id}
                readOnly
                size="sm"
                disabled={disabled}
                className="min-w-0 [&_textarea]:max-h-48 [&_textarea]:min-w-0"
                value={description}
                onSelect={({ currentTarget }) =>
                  setSelection(
                    currentTarget.value
                      .slice(currentTarget.selectionStart, currentTarget.selectionEnd)
                      .trim(),
                  )
                }
              />
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={disabled || !selection || tooLong}
              onClick={() => {
                onChange(selection);
                close();
              }}
            >
              Добавить выделенное
            </Button>
            <span className="text-xs tabular-nums text-muted-foreground">
              {selection.length} / 4000
            </span>
          </div>
          {tooLong && <Status>Выделите не больше 4000 символов.</Status>}
        </div>
      )}
    </div>
  );
}

export function TaskMessagePreview({ message }: { message: string }) {
  const label = useId();
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <h4 id={label} className="text-sm font-medium">
        Предпросмотр сообщения
      </h4>
      <pre
        aria-labelledby={label}
        tabIndex={0}
        className="panel-scroll max-h-40 min-w-0 rounded-md bg-muted/50 p-2 font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        {message}
      </pre>
    </div>
  );
}
