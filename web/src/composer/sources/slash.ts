import type { ComposerApi } from '../api'
import type { MenuItem, TriggerSource } from '../triggers/types'

// maxMenuItems bounds one group: a catalog of hundreds of prompts must not
// become a menu of hundreds of rows.
export const maxMenuItems = 50

// matches answers whether any field contains the query, ignoring case. Which
// fields a source offers decides what a search reaches: a command matches on
// its id and title, never on the sentence that describes it.
export function matches(query: string, ...fields: string[]): boolean {
  const needle = query.toLowerCase()
  return fields.some((field) => field.toLowerCase().includes(needle))
}

// abortError is what a source answers a caller that no longer wants the
// answer: the menu drops the failure with the generation that asked.
function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError')
}

// raceAbort settles with the shared load, unless this caller's signal fires
// first: an aborted caller never receives an answer it no longer wants.
function raceAbort<T>(load: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortError())
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    load.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (cause) => {
        signal.removeEventListener('abort', onAbort)
        reject(cause)
      },
    )
  })
}

interface Flight<T> {
  promise: Promise<T[]>
  controller: AbortController
  waiters: number
}

// cached loads a list once per composer, and again after a failed load. The
// first caller starts one request and every caller until it lands shares it,
// so a menu refining itself cannot stack list requests. A caller's signal
// decides only whether that caller still wants the answer: one abort never
// takes the load from the others, and the request is cancelled only once its
// last caller goes away. A caller that aborts gets no answer.
function cached<T>(load: (signal: AbortSignal) => Promise<T[]>): (signal: AbortSignal) => Promise<T[]> {
  let items: T[] | null = null
  let flight: Flight<T> | null = null
  return async (signal) => {
    if (signal.aborted) {
      throw abortError()
    }
    if (items !== null) {
      return items
    }
    let active = flight
    if (active === null) {
      const controller = new AbortController()
      const promise = load(controller.signal).catch((cause: unknown) => {
        if (flight === active) {
          flight = null
        }
        throw cause
      })
      active = { promise, controller, waiters: 0 }
      flight = active
      void promise.then(
        (loaded) => {
          items = loaded
          if (flight === active) {
            flight = null
          }
        },
        () => {
          if (flight === active) {
            flight = null
          }
        },
      )
    }
    const joined = active
    joined.waiters += 1
    try {
      return await raceAbort(joined.promise, signal)
    } finally {
      joined.waiters -= 1
      if (joined.waiters === 0 && flight === joined) {
        flight = null
        joined.controller.abort()
      }
    }
  }
}

// commandSource lists the custom commands the config provides. The skill
// kind is left to skillSource, which names a skill the way the attach route
// takes it.
export function commandSource(api: ComposerApi): TriggerSource {
  const list = cached((signal) => api.listCommands(signal))
  return {
    name: 'commands',
    title: 'Commands',
    trigger: '/',
    fetch: async (query, signal) =>
      (await list(signal))
        .filter((command) => command.kind === 'custom' && matches(query, command.id, command.title))
        .slice(0, maxMenuItems)
        .map(
          (command): MenuItem => ({
            id: `command:${command.id}`,
            label: `/${command.title}`,
            detail:
              command.description !== ''
                ? command.description
                : command.args.map((arg) => arg.title).join(', '),
            pick: { kind: 'command', command },
          }),
        ),
  }
}

// skillSource lists the enabled skills by name, because the attach route
// takes a name and answers the Markdown the agent reads.
export function skillSource(api: ComposerApi): TriggerSource {
  const list = cached((signal) => api.listSkills(signal))
  return {
    name: 'skills',
    title: 'Skills',
    trigger: '/',
    fetch: async (query, signal) =>
      (await list(signal))
        .filter((skill) => !skill.disabled && matches(query, skill.name, skill.description))
        .slice(0, maxMenuItems)
        .map(
          (skill): MenuItem => ({
            id: `skill:${skill.name}`,
            label: `/${skill.name}`,
            detail: skill.description,
            pick: { kind: 'skill', name: skill.name },
          }),
        ),
  }
}

// mcpPromptSource lists the prompts the configured MCP servers offer. The
// label is the server and the prompt, the pair the run route takes.
export function mcpPromptSource(api: ComposerApi): TriggerSource {
  const list = cached((signal) => api.listMcpPrompts(signal))
  return {
    name: 'mcp',
    title: 'MCP prompts',
    trigger: '/',
    fetch: async (query, signal) =>
      (await list(signal))
        .filter((prompt) => matches(query, prompt.client_id, prompt.prompt_id, prompt.title))
        .slice(0, maxMenuItems)
        .map(
          (prompt): MenuItem => ({
            id: `mcp:${prompt.id}`,
            label: `/${prompt.client_id}:${prompt.prompt_id}`,
            detail: prompt.title,
            pick: { kind: 'mcp', prompt },
          }),
        ),
  }
}
