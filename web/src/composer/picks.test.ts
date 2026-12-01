import { describe, expect, it, vi } from 'vitest'

import { createToasts } from '../app/toasts'
import type { ComposerApi } from './api'
import { handlePick, skillFiles, type PickDeps } from './picks'
import type { PickEditor } from './triggers/types'

function deps(api: Partial<ComposerApi>, askArgs = vi.fn(), pending = () => false) {
  const opened = vi.fn()
  const runStarted = vi.fn()
  const runSucceeded = vi.fn()
  const runSettled = vi.fn()
  const toasts = createToasts()
  const runAction = vi.fn(async () => true)
  const runSystem = vi.fn()
  // settle stands in for the container: the real one chooses between the
  // editor and the pick's stored draft from the live view.
  const settle = vi.fn((into: PickEditor, _token: string) => into.replace(null))
  const pick: PickDeps = {
    api: api as ComposerApi,
    ensureSession: async () => 's1',
    toasts,
    askArgs,
    opened,
    runPending: pending,
    runStarted,
    runSucceeded,
    runSettled,
    runAction,
    runSystem,
    settle,
  }
  return { ...pick, toasts, opened, runStarted, runSucceeded, runSettled, runAction, runSystem, settle }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

// editor stands in for the real one: a pick that resolves writes the part
// and answers true, a stale span answers false and changes nothing. token
// is the typed trigger the pick saw.
function editor(replaced = true, token = '/hello') {
  return { replace: vi.fn(() => replaced), token: () => token }
}

const hello = { id: 'project:hello', title: 'project:hello', description: '', kind: 'custom', args: [] }

describe('handlePick', () => {
  it('turns a skill into a chip', () => {
    const into = editor()
    handlePick({ kind: 'skill', name: 'go-tests' }, into, deps({}))
    expect(into.replace).toHaveBeenCalledWith({ kind: 'skill', name: 'go-tests' })
  })

  it('runs a command with no arguments at once and clears the trigger after it', async () => {
    const order: string[] = []
    const runCommand = vi.fn(async () => {
      order.push('run')
    })
    const into = { replace: vi.fn(() => (order.push('replace'), true)), token: () => '/hello' }
    const d = deps({ runCommand })
    handlePick({ kind: 'command', command: hello }, into, d)
    await flush()
    expect(runCommand).toHaveBeenCalledWith('s1', 'project:hello', {})
    expect(d.settle).toHaveBeenCalledWith(into, '/hello')
    expect(into.replace).toHaveBeenCalledWith(null)
    // The trigger leaves the draft only once the run went through.
    expect(order).toEqual(['run', 'replace'])
    expect(d.opened).toHaveBeenCalledWith('s1')
  })

  it('asks for the arguments of one that has them, then runs it', async () => {
    const runMcpPrompt = vi.fn(async () => undefined)
    const askArgs = vi.fn()
    const prompt = { id: 'gh:t', client_id: 'gh', prompt_id: 't', title: 'Triage', description: '', args: [{ id: 'topic', title: 'Topic', description: '', required: true }] }
    const into = editor()
    handlePick({ kind: 'mcp', prompt }, into, deps({ runMcpPrompt }, askArgs))
    expect(askArgs).toHaveBeenCalledWith(expect.objectContaining({ title: '/gh:t', args: prompt.args }))
    expect(runMcpPrompt).not.toHaveBeenCalled()
    await askArgs.mock.calls[0][0].run({ topic: 'parser' })
    expect(runMcpPrompt).toHaveBeenCalledWith('s1', prompt, { topic: 'parser' })
    expect(into.replace).toHaveBeenCalledWith(null)
  })

  it('toasts a command the gateway refused and leaves the trigger in place', async () => {
    const askArgs = vi.fn()
    const d = deps({ runCommand: vi.fn(async () => Promise.reject(new Error('x'))) }, askArgs)
    const into = editor()
    handlePick({ kind: 'command', command: { id: 'a', title: 'a', description: '', kind: 'custom', args: [] } }, into, d)
    await flush()
    expect(d.toasts.get()[0]?.tone).toBe('error')
    expect(into.replace).not.toHaveBeenCalled()
    expect(d.opened).not.toHaveBeenCalled()
    // A run with nothing to fill in has no form to give back.
    expect(askArgs).not.toHaveBeenCalled()
  })

  it('ignores a run pick while its session is already running one', async () => {
    const runCommand = vi.fn(async () => undefined)
    const askArgs = vi.fn()
    const d = deps({ runCommand }, askArgs, () => true)
    handlePick({ kind: 'command', command: hello }, editor(), d)
    await flush()
    expect(runCommand).not.toHaveBeenCalled()
    expect(askArgs).not.toHaveBeenCalled()
    expect(d.runStarted).not.toHaveBeenCalled()
    // A chip is not a run: it still lands while a run is in flight.
    const into = editor()
    handlePick({ kind: 'skill', name: 'go-tests' }, into, d)
    expect(into.replace).toHaveBeenCalledWith({ kind: 'skill', name: 'go-tests' })
  })

  it('brackets a run with runStarted and runSettled and reports its success between', async () => {
    const order: string[] = []
    const d = deps({
      runCommand: async () => {
        order.push('run')
      },
    })
    d.runStarted.mockImplementation(() => order.push('started'))
    d.runSucceeded.mockImplementation(() => order.push('succeeded'))
    d.runSettled.mockImplementation(() => order.push('settled'))
    handlePick({ kind: 'command', command: hello }, editor(), d)
    await flush()
    expect(order).toEqual(['started', 'run', 'succeeded', 'settled'])
  })

  it('reports no success when the run is refused', async () => {
    const d = deps({ runCommand: vi.fn(async () => Promise.reject(new Error('x'))) })
    handlePick({ kind: 'command', command: hello }, editor(), d)
    await flush()
    expect(d.runStarted).toHaveBeenCalledWith()
    expect(d.runSucceeded).not.toHaveBeenCalled()
  })

  it('gives the argument form back with the values a refused run came back with', async () => {
    const runCommand = vi.fn(async () => Promise.reject(new Error('x')))
    const askArgs = vi.fn()
    const d = deps({ runCommand }, askArgs)
    const fix = {
      id: 'user:fix',
      title: 'user:fix',
      description: '',
      kind: 'custom',
      args: [{ id: 'FILE', title: 'File', description: '', required: true }],
    }
    handlePick({ kind: 'command', command: fix }, editor(), d)
    expect(askArgs).toHaveBeenCalledTimes(1)
    await askArgs.mock.calls[0][0].run({ FILE: 'parser.go' })
    expect(d.toasts.get()).toHaveLength(1)
    // The form comes back with what was typed, so the reason can be fixed.
    expect(askArgs).toHaveBeenCalledTimes(2)
    expect(askArgs.mock.calls[1][0]).toMatchObject({
      title: '/user:fix',
      args: fix.args,
      initial: { FILE: 'parser.go' },
    })
    expect(d.opened).not.toHaveBeenCalled()
  })

  it('gives its form back with the typed values when a run is already pending', async () => {
    let pending = false
    const runCommand = vi.fn(async () => undefined)
    const askArgs = vi.fn()
    const d = deps({ runCommand }, askArgs, () => pending)
    const fix = {
      id: 'user:fix',
      title: 'user:fix',
      description: '',
      kind: 'custom',
      args: [{ id: 'FILE', title: 'File', description: '', required: true }],
    }
    handlePick({ kind: 'command', command: fix }, editor(), d)
    expect(askArgs).toHaveBeenCalledTimes(1)
    // Another run of the session started while the form was open.
    pending = true
    await askArgs.mock.calls[0][0].run({ FILE: 'parser.go' })
    expect(runCommand).not.toHaveBeenCalled()
    expect(d.toasts.get()).toHaveLength(0)
    // The typed values are not dropped: the form comes back with them.
    expect(askArgs).toHaveBeenCalledTimes(2)
    expect(askArgs.mock.calls[1][0]).toMatchObject({ initial: { FILE: 'parser.go' } })
  })

  it('leaves the draft alone when the picked span is already gone', async () => {
    const runCommand = vi.fn(async () => undefined)
    const stale = editor(false)
    const d = deps({ runCommand })
    handlePick({ kind: 'command', command: hello }, stale, d)
    await flush()
    // The run was the pick's request and it went through; only the draft
    // edit is refused, so nothing is removed twice.
    expect(runCommand).toHaveBeenCalledWith('s1', 'project:hello', {})
    expect(stale.replace).toHaveBeenCalledWith(null)
    expect(d.opened).toHaveBeenCalledWith('s1')
    const chip = editor(false)
    handlePick({ kind: 'skill', name: 'go-tests' }, chip, deps({}))
    expect(chip.replace).toHaveBeenCalledWith({ kind: 'skill', name: 'go-tests' })
  })

  it('clears the trigger and runs a System command at once', () => {
    const into = { replace: vi.fn(() => true), token: () => '/reload' }
    const d = deps({})
    handlePick({ kind: 'system', command: 'reload_config' }, into, d)
    expect(into.replace).toHaveBeenCalledWith(null)
    expect(d.runSystem).toHaveBeenCalledWith('reload_config')
    expect(d.runAction).not.toHaveBeenCalled()
  })

  it('puts a text-taking action in a leading chip at once', () => {
    const runAction = vi.fn()
    const editor = { replace: vi.fn(), token: () => '/note' }
    handlePick({ kind: 'action', action: 'note' }, editor, { ...deps({}), runAction })
    expect(editor.replace).toHaveBeenLastCalledWith({ kind: 'command', id: 'note', label: '/note' })
    expect(runAction).not.toHaveBeenCalled()
  })

  it('runs a pick-at-once action and clears the trigger only after it succeeds', async () => {
    const runAction = vi.fn(async () => true)
    const into = { replace: vi.fn(() => true), token: () => '/export' }
    const d = { ...deps({}), runAction }
    handlePick({ kind: 'action', action: 'export' }, into, d)
    expect(runAction).toHaveBeenCalledWith('export', '')
    // The typed trigger stays while the action runs: a refusal must leave
    // the draft exactly as the person wrote it.
    expect(into.replace).not.toHaveBeenCalled()
    await flush()
    expect(d.settle).toHaveBeenCalledWith(into, '/export')
    expect(into.replace).toHaveBeenCalledWith(null)
  })

  it('leaves the draft alone when a pick-at-once action is refused', async () => {
    const into = { replace: vi.fn(), token: () => '/compact' }
    const d = { ...deps({}), runAction: vi.fn(async () => false) }
    handlePick({ kind: 'action', action: 'compact' }, into, d)
    await flush()
    expect(into.replace).not.toHaveBeenCalled()
    expect(d.settle).not.toHaveBeenCalled()
  })

  it('runs a pick-at-once action even when the span is stale and leaves the draft', async () => {
    const runAction = vi.fn(async () => true)
    const stale = { replace: vi.fn(() => false), token: () => '/export' }
    handlePick({ kind: 'action', action: 'export' }, stale, { ...deps({}), runAction })
    await flush()
    expect(runAction).toHaveBeenCalledWith('export', '')
    expect(stale.replace).toHaveBeenCalledWith(null)
  })

  it('creates the session only after the run succeeds', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const d = deps({ runCommand: () => gate })
    const into = editor()
    handlePick({ kind: 'command', command: hello }, into, d)
    await flush()
    expect(d.opened).not.toHaveBeenCalled()
    expect(into.replace).not.toHaveBeenCalled()
    release()
    await flush()
    expect(d.opened).toHaveBeenCalledWith('s1')
  })
})

describe('skillFiles', () => {
  it('reads each skill as a Markdown file', async () => {
    const files = await skillFiles({ attachSkill: async (name: string) => ({ name: `${name}.md`, mime_type: 'text/markdown', content: '# Go tests' }) } as ComposerApi, ['go-tests'])
    expect(files[0].name).toBe('go-tests.md')
    expect(files[0].type).toBe('text/markdown')
    // The test setup gives jsdom's Blob the text() a browser has, so the
    // file reads the way production reads it.
    expect(await files[0].text()).toBe('# Go tests')
  })
})
