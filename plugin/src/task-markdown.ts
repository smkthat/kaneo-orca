import type { TaskCard } from './protocol.ts'

/** Только для явной команды «Копировать Markdown» в карточке. */
export function renderMarkdown(task: Pick<TaskCard, 'title' | 'description'>) {
  return ['# ' + task.title, task.description.trim()].filter(Boolean).join('\n\n')
}
