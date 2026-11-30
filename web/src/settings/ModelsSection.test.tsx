import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import { bootstrapSchema } from '../api/wire'
import type { ModelChoice } from '../composer/api'
import Modal from '../interactions/Modal'
import { choiceKey, modelsSection, switchError } from './ModelsSection'
import type { SettingsServices } from './services'
import { fakeSettingsApi, settingsServices } from './testing'

const Models = modelsSection.Body

const choices: ModelChoice[] = [
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'sonnet', name: 'Claude Sonnet', context_window: 200_000, can_reason: true, effort_levels: [], default_effort: '' },
  { provider: 'anthropic', provider_name: 'Anthropic', id: 'haiku', name: 'Claude Haiku', context_window: 200_000, can_reason: false, effort_levels: [], default_effort: '' },
  { provider: 'openai', provider_name: 'OpenAI', id: 'gpt', name: 'GPT', context_window: 128_000, can_reason: true, effort_levels: [], default_effort: '' },
]

function services({ ready = true }: { ready?: boolean } = {}): SettingsServices {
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
      // The bootstrap's own agent_ready is not the model's: only a model
      // frame or the select route moves the model's (Task 13 fix round 1).
      model: {
        id: 'sonnet',
        name: 'Claude Sonnet',
        provider: 'anthropic',
        context_window: 1,
        agent_ready: ready,
        small: { id: 'haiku', provider: 'anthropic' },
      },
      agent_ready: true,
      config_stale: false,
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

  // Ruling R24: Settings words a refusal itself, with the gateway's own
  // sentence after it as a detail.
  it('switches the small model and words a refusal itself', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockRejectedValue(new HttpError(409, 'agent_busy', 'the agent is busy'))
    render(<Models services={value} />)
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Small model' }), 'GPT')
    expect(value.api.selectModel).toHaveBeenCalledWith('small', 'openai', 'gpt')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual([
      'The model could not be switched. The agent is busy.',
    ])
    expect(screen.getByRole('combobox', { name: 'Small model' }), 'a refused switch shows the model in use').toHaveDisplayValue('Claude Haiku')
  })

  // Reviewer major: the readiness gate read the bootstrap's own flag, which
  // nothing updates; the model's flag is what the composer reads and what a
  // model frame moves.
  it('follows the agent becoming ready', async () => {
    const value = services({ ready: false })
    render(<Models services={value} />)
    const main = await screen.findByRole('combobox', { name: 'Main model' })
    expect(main).toBeDisabled()
    expect(screen.getByText(/Finish setting up Crush in the terminal/)).toBeInTheDocument()
    act(() =>
      value.store.applyFrame({
        seq: 1,
        type: 'model_changed',
        payload: {
          id: 'sonnet',
          name: 'Claude Sonnet',
          provider: 'anthropic',
          context_window: 1,
          agent_ready: true,
          small: { id: 'haiku', provider: 'anthropic' },
        },
      }),
    )
    expect(main, 'the model frame enables the select').toBeEnabled()
    expect(screen.queryByText(/Finish setting up Crush in the terminal/)).toBeNull()
  })

  // Task 14 carry: a detail the gateway left without punctuation gets a
  // period, and one that ends its own sentence keeps it.
  it('closes the gateway detail whatever punctuation it had', () => {
    expect(switchError(new HttpError(409, 'busy', 'the agent is busy'))).toBe(
      'The model could not be switched. The agent is busy.',
    )
    expect(switchError(new HttpError(409, 'busy', 'Try again in a moment.'))).toBe(
      'The model could not be switched. Try again in a moment.',
    )
    expect(switchError(new HttpError(409, 'busy', ''))).toBe('The model could not be switched.')
  })

  it('says only its own sentence when the gateway gave none', async () => {
    const value = services()
    vi.mocked(value.api.selectModel).mockRejectedValue(new Error('offline'))
    render(<Models services={value} />)
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Main model' }), 'GPT')
    expect(value.toasts.get().map((toast) => toast.text)).toEqual(['The model could not be switched.'])
  })

  // The two reads settle apart: one failing must not hide the other.
  it('shows the models when the providers read fails', async () => {
    const value = services()
    vi.mocked(value.api.signInProviders).mockRejectedValue(new HttpError(500, 'list_providers', 'x'))
    render(<Models services={value} />)
    expect(await screen.findByRole('combobox', { name: 'Main model' })).toBeEnabled()
    expect(await screen.findByText('The providers could not be read.')).toBeInTheDocument()
    expect(screen.queryByText('The models could not be read.')).toBeNull()
  })

  it('shows the providers when the models read fails', async () => {
    const value = services()
    vi.mocked(value.api.modelChoices).mockRejectedValue(new HttpError(500, 'list_models', 'x'))
    render(<Models services={value} />)
    expect(await screen.findByRole('button', { name: 'Sign in to OpenAI' })).toBeInTheDocument()
    expect(screen.getByText('The models could not be read.')).toBeInTheDocument()
    expect(screen.queryByText('The providers could not be read.')).toBeNull()
  })

  it('shows the choice being switched to, and waits before another', async () => {
    const value = services()
    let finish: (info: Awaited<ReturnType<SettingsServices['api']['selectModel']>>) => void = () => undefined
    vi.mocked(value.api.selectModel).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    render(<Models services={value} />)
    const main = await screen.findByRole('combobox', { name: 'Main model' })
    await userEvent.selectOptions(main, 'GPT')
    expect(main, 'the choice being switched to shows').toHaveDisplayValue('GPT')
    expect(main).toHaveAttribute('aria-busy', 'true')
    await userEvent.selectOptions(main, choiceKey('anthropic', 'haiku'))
    expect(value.api.selectModel, 'the second pick waits for the first').toHaveBeenCalledTimes(1)
    act(() =>
      finish({
        id: 'gpt',
        name: 'GPT',
        provider: 'openai',
        context_window: 1,
        agent_ready: true,
        can_reason: true,
        effort_levels: [],
        reasoning_effort: '',
        think: false,
      }),
    )
    await act(async () => undefined)
    expect(main).toHaveDisplayValue('GPT')
    expect(main).not.toHaveAttribute('aria-busy')
  })

  // Two providers can share a display name: the groups are keyed by id.
  it('keeps two providers that share a display name apart', async () => {
    const value = services()
    vi.mocked(value.api.modelChoices).mockResolvedValue([
      { provider: 'a', provider_name: 'Same', id: 'one', name: 'Model one', context_window: 1, can_reason: false, effort_levels: [], default_effort: '' },
      { provider: 'b', provider_name: 'Same', id: 'two', name: 'Model two', context_window: 1, can_reason: false, effort_levels: [], default_effort: '' },
    ])
    render(<Models services={value} />)
    const main = await screen.findByRole('combobox', { name: 'Main model' })
    expect(within(main).getAllByRole('group')).toHaveLength(2)
  })

  it('lists the providers and opens the sign-in on one', async () => {
    const value = services()
    render(<Models services={value} />)
    expect(await screen.findByText('Signed in')).toBeInTheDocument()
    expect(screen.getByText('Not signed in')).toBeInTheDocument()
    // WCAG 2.5.3: the accessible name contains the visible text.
    expect(screen.getByRole('button', { name: 'Sign in again to Anthropic' })).toHaveTextContent('Sign in again')
    expect(screen.getByRole('button', { name: 'Sign in to OpenAI' })).toHaveTextContent('Sign in')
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
