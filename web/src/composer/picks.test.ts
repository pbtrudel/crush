import { describe, expect, it, vi } from 'vitest'

import { createToasts } from '../app/toasts'
import type { ComposerApi } from './api'
import { handlePick, skillFiles, type PickDeps } from './picks'

function deps(api: Partial<ComposerApi>, askArgs = vi.fn()) {
  const opened = vi.fn()
  const toasts = createToasts()
  const pick: PickDeps = { api: api as ComposerApi, ensureSession: async () => 's1', toasts, askArgs, opened }
  return { ...pick, toasts, opened }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

// editor stands in for the real one: a pick that resolves writes the part
// and answers true, a stale span answers false and changes nothing.
function editor(replaced = true) {
  return { replace: vi.fn(() => replaced) }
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
    const into = { replace: vi.fn(() => (order.push('replace'), true)) }
    const d = deps({ runCommand })
    handlePick({ kind: 'command', command: hello }, into, d)
    await flush()
    expect(runCommand).toHaveBeenCalledWith('s1', 'project:hello', {})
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
    const d = deps({ runCommand: vi.fn(async () => Promise.reject(new Error('x'))) })
    const into = editor()
    handlePick({ kind: 'command', command: { id: 'a', title: 'a', description: '', kind: 'custom', args: [] } }, into, d)
    await flush()
    expect(d.toasts.get()[0]?.tone).toBe('error')
    expect(into.replace).not.toHaveBeenCalled()
    expect(d.opened).not.toHaveBeenCalled()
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
    // jsdom's Blob has no text(): read the file the way the browser sends
    // it, through a reader.
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(files[0])
    })
    expect(text).toBe('# Go tests')
  })
})
