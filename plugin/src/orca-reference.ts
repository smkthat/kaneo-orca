const jiraKey = /^[a-z][a-z\d_]*-\d+$/i

// Без подсказки о провайдере Orca распознаёт только однозначные маршруты.
// Например, /owner/repo/issues/1 на произвольном хосте неоднозначен.
function supported(url: URL) {
  const host = url.hostname.replace(/^www\./, '')
  const path = url.pathname.replace(/\/+$/, '')
  if (host === 'linear.app') {
    return !url.port && /^\/[a-z\d][a-z\d_-]*\/issue\/(?=[a-z\d_]*[a-z])[a-z\d][a-z\d_]*-\d+(?:\/[^/]+)?$/i.test(path)
  }
  const git = /^\/[^/]+\/[^/]+\/(pull|pulls|issues)\/(\d+)(?:\/|$)/.exec(path)
  const gitlab = /^\/.+\/-\/(?:merge_requests|issues(?:\/incident)?|work_items)\/(\d+)(?:\/|$)/.exec(path)
  const bitbucket = /^\/(.+)\/pull-requests\/(\d+)(?:\/|$)/.exec(path)
  const azure = /^\/.+\/_git\/[^/]+\/pullrequest\/(\d+)(?:\/|$)/.exec(path)
  const positive = (number?: string) => Number.isSafeInteger(Number(number)) && Number(number) > 0
  if (host === 'github.com') return git?.[1] !== 'pulls' && positive(git?.[2])
  if (host === 'codeberg.org') return git?.[1] !== 'pull' && positive(git?.[2])
  if (host === 'gitlab.com') return positive(gitlab?.[1])
  if (host === 'dev.azure.com') return positive(azure?.[1])
  if (host === 'bitbucket.org') return positive(bitbucket?.[2]) || (git?.[1] === 'issues' && positive(git[2]))
  if (positive(azure?.[1]) || positive(gitlab?.[1]) || (git?.[1] !== 'issues' && positive(git?.[2]))) return true
  if (bitbucket && /(?:^|\/)projects\/[^/]+\/repos\/[^/]+$/.test(bitbucket[1])) return positive(bitbucket[2])
  if (path.includes('/repos/')) return false
  return /\/browse\/[a-z][a-z\d_]*-\d+$/i.test(path) || /^(?:\/[^/]+)?\/issues\/[A-Z][A-Z\d_]*-\d+$/.test(path) ||
    /\/projects\/[^/]+\/(?:issues|queues\/custom\/\d+)\/[a-z][a-z\d_]*-\d+$/i.test(path)
}

export function worktreeReference(source: string) {
  const value = source.trim()
  if (!value || jiraKey.test(value)) return value
  const url = URL.parse(value)
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || !supported(url)) {
    throw new Error('В источнике укажите ссылку на задачу, PR или MR, поддерживаемую Orca, либо ключ Jira.')
  }
  // CLI всё равно уберёт параметры и фрагмент перед сохранением ссылки.
  url.search = ''
  url.hash = ''
  return url.href
}
