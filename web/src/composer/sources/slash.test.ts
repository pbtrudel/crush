import { describe, expect, it, vi } from 'vitest'

import type { ComposerApi } from '../api'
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
  })

  it('names an MCP prompt by its server', async () => {
    const prompt = { id: 'github:triage', client_id: 'github', prompt_id: 'triage', title: 'Triage an issue', description: 'Sort it', args: [] }
    const source = mcpPromptSource(api({ listMcpPrompts: async () => [prompt] }))
    expect(await source.fetch('tri', signal)).toEqual([
      { id: 'mcp:github:triage', label: '/github:triage', detail: 'Triage an issue', pick: { kind: 'mcp', prompt } },
    ])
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

  it('passes the caller signal to every list call', async () => {
    const listCommands = vi.fn(async () => [])
    const listSkills = vi.fn(async () => [])
    const listMcpPrompts = vi.fn(async () => [])
    const controller = new AbortController()
    await commandSource(api({ listCommands })).fetch('', controller.signal)
    await skillSource(api({ listSkills })).fetch('', controller.signal)
    await mcpPromptSource(api({ listMcpPrompts })).fetch('', controller.signal)
    expect(listCommands).toHaveBeenCalledWith(controller.signal)
    expect(listSkills).toHaveBeenCalledWith(controller.signal)
    expect(listMcpPrompts).toHaveBeenCalledWith(controller.signal)
  })
})
