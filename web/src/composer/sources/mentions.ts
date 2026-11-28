import type { ComposerApi, SkippedMention } from '../api'
import type { MenuItem, TriggerSource } from '../triggers/types'

// maxPromptMentions is the gateway's cap on the files one prompt may
// mention. The composer refuses a larger draft before any request, so a
// draft is never lost to a 400 it could have been told about first.
export const maxPromptMentions = 20

// splitPath names a workspace path by its base, its directory beside it.
export function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

// mentionSource completes workspace files for @. The gateway answers every
// query fresh, gitignore-aware and capped, so nothing is cached here: a new
// character is a new question. The menu's signal rides along, so a query
// nobody is looking at anymore cancels its request.
export function mentionSource(api: ComposerApi): TriggerSource {
  return {
    name: 'files',
    title: 'Files',
    trigger: '@',
    fetch: async (query, signal) =>
      (await api.completeFiles(query, signal)).map((path): MenuItem => {
        const { name, dir } = splitPath(path)
        return { id: `file:${path}`, label: name, detail: dir, pick: { kind: 'mention', path } }
      }),
  }
}

// skipReasons turns the gateway's generic reason into the sentence a toast
// shows. A reason a later gateway adds stays readable as it came instead
// of failing the whole report.
const skipReasons: Record<string, string> = {
  too_large: 'too large to attach',
  missing: 'not found',
  not_a_file: 'not a file',
}

// skippedMentionsText names every mention the gateway did not attach, with
// the reason it was left out, in one sentence for one toast.
export function skippedMentionsText(skipped: readonly SkippedMention[]): string {
  const named = skipped.map(({ path, reason }) => {
    const human = skipReasons[reason] ?? (reason === '' ? 'not attached' : reason)
    return `@${path} (${human})`
  })
  return named.length === 0 ? '' : `Skipped ${named.join(', ')}.`
}
