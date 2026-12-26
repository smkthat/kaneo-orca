import type { TaskCard } from './protocol.ts'

/** Формат общий для предпросмотра, отправки в чат и первого сообщения в дереве. */
export function taskMessage(
  task: Pick<TaskCard, 'key' | 'url'>,
  instruction: string,
  excerpt = '',
) {
  const fragment = excerpt.trim()
  return [
    'Kaneo ' + task.key.replace(/\s+/g, ' ').trim() + '\n' + task.url,
    fragment && 'Фрагмент описания\n' + fragment.split(/\r?\n/).map(line => '> ' + line).join('\n'),
    instruction.trim(),
  ].filter(Boolean).join('\n\n')
}
