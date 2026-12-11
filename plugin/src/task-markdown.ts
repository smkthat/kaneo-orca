import type { TaskCard } from './protocol.ts'

function plainLine(value: string) {
  return value.trim().replace(/\s+/g, ' ').replace(/[\\`*_#[\]<>~]/g, '\\$&')
}

export function renderMarkdown(task: TaskCard) {
  return [
    `# ${plainLine(task.key)} — ${plainLine(task.title)}`,
    '',
    `- **ID** ${plainLine(task.id)}`,
    `- **Статус** ${plainLine(task.statusName || task.status)}`,
    `- **Приоритет** ${plainLine(task.priority) || '—'}`,
    `- **Исполнитель** ${plainLine(task.assignee) || '—'}`,
    `- **Метки** ${task.labels.map(plainLine).join(', ') || '—'}`,
    `- **Kaneo** <${task.url}>`,
    '',
    '## Описание',
    '',
    task.description.trim() || 'Описание отсутствует.',
    '',
  ].join('\n')
}
