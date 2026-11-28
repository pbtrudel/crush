import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi, SkillInfo } from '../api'
import { commandSource, matches, maxMenuItems, mcpPromptSource, skillSource } from './slash'

function api(overrides: Partial<ComposerApi>): ComposerApi {
  return overrides as ComposerApi
}

// signal is a live signal: every source passes the one it is given to the
// API call it makes.
const signal = new AbortController().signal

describe('the / sources', () => {
  it('lists the custom commands that match, never the skill kind', async () => {
    const listCommands = vi.fn(async () => [
      { id: 'user:fix', title: 'user:fix', description: '', kind: 'custom', args: [{ id: 'FILE', title: 'File', description: '', required: true }] },
      { id: 'project:hello', title: 'project:hello', description: 'Say hello', kind: 'custom', args: [] },
      { id: 'user:go-tests', title: 'user:go-tests', description: 'Run them', kind: 'skill', args: [] },
    ])
    const source = commandSource(api({ listCommands }))
    expect((await source.fetch('', signal)).map((item) => item.label)).toEqual(['/user:fix', '/project:hello'])
    expect((await source.fetch('HELLO', signal)).map((item) => item.detail)).toEqual(['Say hello'])
    expect((await source.fetch('fix', signal))[0].detail).toBe('File')
    expect(listCommands).toHaveBeenCalledTimes(1)
  })

  it('matches a command on its id and label, never its description', async () => {
    const source = commandSource(
      api({
        listCommands: async () => [
          { id: 'user:fix', title: 'user:fix', description: 'zebra crossing', kind: 'custom', args: [] },
        ],
      }),
    )
    expect(await source.fetch('zebra', signal)).toEqual([])
    expect((await source.fetch('user:fix', signal)).map((item) => item.label)).toEqual(['/user:fix'])
    expect(matches('FIX', 'user:fix', 'fix things')).toBe(true)
    expect(matches('nope', 'user:fix', 'fix things')).toBe(false)
  })

  it('bounds one group', async () => {
    const commands = Array.from({ length: 60 }, (_, index) => ({
      id: `user:c${index}`,
      title: `user:c${index}`,
      description: '',
      kind: 'custom',
      args: [],
    }))
    const source = commandSource(api({ listCommands: async () => commands }))
    expect(await source.fetch('', signal)).toHaveLength(maxMenuItems)
    expect(maxMenuItems).toBe(50)
  })

  it('lists the enabled skills by name', async () => {
    const source = skillSource(
      api({
        listSkills: async () => [
          { name: 'go-tests', description: 'Run the Go tests', disabled: false },
          { name: 'old', description: '', disabled: true },
        ],
      }),
    )
    expect(await source.fetch('go', signal)).toEqual([
      { id: 'skill:go-tests', label: '/go-tests', detail: 'Run the Go tests', pick: { kind: 'skill', name: 'go-tests' } },
    ])
    // P8: a skill matches on its name (its label), never its description.
    expect(await source.fetch('Run the', signal)).toEqual([])
  })

  it('names an MCP prompt by its server', async () => {
    const prompt = { id: 'github:triage', client_id: 'github', prompt_id: 'triage', title: 'Triage an issue', description: 'Sort it', args: [] }
    const source = mcpPromptSource(api({ listMcpPrompts: async () => [prompt] }))
    expect(await source.fetch('tri', signal)).toEqual([
      { id: 'mcp:github:triage', label: '/github:triage', detail: 'Triage an issue', pick: { kind: 'mcp', prompt } },
    ])
    // P8: the server and the prompt are the label; the title and the
    // description are the detail and never match.
    expect(await source.fetch('Sort it', signal)).toEqual([])
    expect(await source.fetch('Triage an issue', signal)).toEqual([])
  })

  it('loads a list again after a failed load', async () => {
    const listSkills = vi
      .fn<ComposerApi['listSkills']>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue([{ name: 'go-tests', description: '', disabled: false }])
    const source = skillSource(api({ listSkills }))
    await expect(source.fetch('', signal)).rejects.toThrow('down')
    expect(await source.fetch('', signal)).toHaveLength(1)
  })

  it('passes a shared abort signal to every list call', async () => {
    const listCommands = vi.fn(async (_signal?: AbortSignal) => [])
    const listSkills = vi.fn(async (_signal?: AbortSignal) => [])
    const listMcpPrompts = vi.fn(async (_signal?: AbortSignal) => [])
    const caller = new AbortController()
    await commandSource(api({ listCommands })).fetch('', caller.signal)
    await skillSource(api({ listSkills })).fetch('', caller.signal)
    await mcpPromptSource(api({ listMcpPrompts })).fetch('', caller.signal)
    for (const list of [listCommands, listSkills, listMcpPrompts]) {
      const passed = list.mock.calls[0][0]
      expect(passed).toBeInstanceOf(AbortSignal)
      // The request belongs to the shared flight, not to one caller: its
      // abort must not take the load away from the others.
      expect(passed).not.toBe(caller.signal)
    }
  })

  it('shares one first load between callers, and an abort only drops its caller', async () => {
    let release: (items: SkillInfo[]) => void = () => undefined
    const listSkills = vi.fn(
      () =>
        new Promise<SkillInfo[]>((resolve) => {
          release = resolve
        }),
    )
    const source = skillSource(api({ listSkills }))
    const aborted = new AbortController()
    const kept = new AbortController()
    const first = source.fetch('', aborted.signal)
    const second = source.fetch('', kept.signal)
    expect(listSkills).toHaveBeenCalledTimes(1)
    aborted.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    release([{ name: 'go-tests', description: '', disabled: false }])
    expect(await second).toHaveLength(1)
    expect(listSkills).toHaveBeenCalledTimes(1)
    // The shared answer is cached for the next caller.
    expect(await source.fetch('', new AbortController().signal)).toHaveLength(1)
    expect(listSkills).toHaveBeenCalledTimes(1)
  })

  it('cancels the shared request when its last caller goes away', async () => {
    let seen: AbortSignal | undefined
    const listSkills = vi.fn((signal?: AbortSignal) => {
      seen = signal
      return new Promise<SkillInfo[]>(() => undefined)
    })
    const source = skillSource(api({ listSkills }))
    const controller = new AbortController()
    const pending = source.fetch('', controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(seen?.aborted).toBe(true)
    // The next caller starts a new request instead of joining the cancelled
    // one.
    listSkills.mockResolvedValueOnce([{ name: 'go-tests', description: '', disabled: false }])
    expect(await source.fetch('', new AbortController().signal)).toHaveLength(1)
    expect(listSkills).toHaveBeenCalledTimes(2)
  })

  it('ignores a joined answer for a caller that already aborted', async () => {
    let release: (items: SkillInfo[]) => void = () => undefined
    const listSkills = vi.fn(
      () =>
        new Promise<SkillInfo[]>((resolve) => {
          release = resolve
        }),
    )
    const source = skillSource(api({ listSkills }))
    const controller = new AbortController()
    const pending = source.fetch('', controller.signal)
    // A second caller keeps the flight alive, so the answer does arrive.
    const kept = source.fetch('', new AbortController().signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    release([{ name: 'go-tests', description: '', disabled: false }])
    expect(await kept).toHaveLength(1)
    expect(listSkills).toHaveBeenCalledTimes(1)
  })
})
