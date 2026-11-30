import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { bootstrapSchema } from '../api/wire'
import type { ModelChoice } from '../composer/api'
import Modal from '../interactions/Modal'
import { modelsSection } from './ModelsSection'
import type { SettingsServices } from './services'
import { fakeSettingsApi, settingsServices } from './testing'

const Models = modelsSection.Body

const choices: ModelChoice[] = [
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'sonnet', name: 'Claude Sonnet', context_window: 200_000, can_reason: true, effort_levels: [], default_effort: '' },
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'haiku', name: 'Claude Haiku', context_window: 200_000, can_reason: false, effort_levels: [], default_effort: '' },
  { provider: 'openai', provider_name: 'OpenAI', id: 'gpt', name: 'GPT', context_window: 128_000, can_reason: true, effort_levels: [], default_effort: '' },
]

function services(): SettingsServices {
  const api = fakeSettingsApi()
  vi.mocked(api.modelChoices).mockResolvedValue(choices)
  vi.mocked(api.signInProviders).mockResolvedValue([
    { id: 'anthropic', name: 'Anthropic', configured: true, methods: ['api_key'], oauth_kind: '' },
    { id: 'openai', name: 'OpenAI', configured: false, methods: ['oauth', 'api_key'], oauth_kind: 'browser' },
  ])
  const value = settingsServices({ api })
  value.store.applyBootstrap(
    bootstrapSchema.parse({
      version: 't',
      working_dir: '/w',
      current_session_id: '',
      sessions: [],
      model: { id: 'sonnet', name: 'Claude Sonnet', provider: 'anthropic', context_window: 1, agent_ready: true, small: { id: 'haiku', provider: 'anthropic' } },
      agent_ready: true,
      permission_mode: 'normal',
      input_mode: 'code',
      lsp: {},
      mcp: {},
      agent_runs: [],
    }),
  )
  return value
}

describe('Models and providers', () => {
  it('shows the main and small models and switches the main one', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockResolvedValue({
      id: 'gpt',
      name: 'GPT',
      provider: 'openai',
      context_window: 1,
      agent_ready: true,
      can_reason: true,
      effort_levels: [],
      reasoning_effort: '',
      think: false,
    })
    render(<Models services={value} />)
    const main = await screen.findByRole('combobox', { name: 'Main model' })
    expect(main).toHaveDisplayValue('Claude Sonnet')
    expect(screen.getByRole('combobox', { name: 'Small model' })).toHaveDisplayValue('Claude Haiku')
    await userEvent.selectOptions(main, 'GPT')
    expect(value.api.selectModel).toHaveBeenCalledWith('main', 'openai', 'gpt')
    expect(value.store.get().bootstrap?.model.id).toBe('gpt')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual(['Main model: GPT.'])
  })

  it('switches the small model and says why a switch was refused', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockRejectedValue(new HttpError(409, 'agent_busy', 'the agent is busy'))
    render(<Models services={value} />)
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Small model' }), 'GPT')
    expect(value.api.selectModel).toHaveBeenCalledWith('small', 'openai', 'gpt')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual(['the agent is busy'])
    expect(screen.getByRole('combobox', { name: 'Small model' }), 'a refused switch shows the model in use').toHaveDisplayValue('Claude Haiku')
  })

  it('lists the providers and opens the sign-in on one', async () => {
    const value = services()
    render(<Models services={value} />)
    expect(await screen.findByText('Signed in')).toBeInTheDocument()
    expect(screen.getByText('Not signed in')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to OpenAI' }))
    expect(value.signIn.get()?.provider).toBe('openai')
  })

  it('reads the lists again once a sign-in closes, and gets the focus back', async () => {
    const value = services()
    // Harness stacks a stand-in sign-in dialog over the section, the way
    // App stacks the real one over Settings.
    function Harness() {
      const request = useSyncExternalStore(value.signIn.subscribe, value.signIn.get)
      return (
        <>
          <div {...(request === null ? {} : { inert: '' })}>
            <Models services={value} />
          </div>
          {request === null ? null : (
            <Modal labelledBy="signin" onEscape={() => value.signIn.close()}>
              <h2 id="signin">Sign in to a provider</h2>
              <button type="button" data-autofocus="">
                Use a key
              </button>
            </Modal>
          )}
        </>
      )
    }
    render(<Harness />)
    const button = await screen.findByRole('button', { name: 'Sign in to OpenAI' })
    expect(value.api.modelChoices).toHaveBeenCalledTimes(1)
    await userEvent.click(button)
    expect(screen.getByRole('button', { name: 'Use a key' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await act(async () => undefined)
    expect(button).toHaveFocus()
    expect(value.api.modelChoices).toHaveBeenCalledTimes(2)
    expect(value.api.signInProviders).toHaveBeenCalledTimes(2)
  })
})
