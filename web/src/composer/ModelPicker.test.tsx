import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useCallback } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Bootstrap, ModelInfo, ParsedFrame } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import { useStore } from '../store/store'
import type { ComposerApi, ModelChoice, ProviderList, RecentModel } from './api'
import ModelPicker, { modelLabel } from './ModelPicker'

const model: ModelInfo = {
  id: 'm1',
  name: 'Model One',
  provider: 'p1',
  context_window: 200000,
  agent_ready: true,
  can_reason: true,
  effort_levels: ['low', 'high'],
  reasoning_effort: 'low',
  think: false,
}

// modelTwo is what the switch route answers: a model that cannot reason.
const modelTwo: ModelInfo = { ...model, id: 'm2', name: 'Model Two', effort_levels: [], can_reason: false }
// modelThree is the model a later frame names, newer than a route answer
// that was still in flight.
const modelThree: ModelInfo = { ...modelTwo, id: 'm3', name: 'Model Three' }

// noFrames stands in for a store whose model no frame has changed.
const noFrames = () => 0

const choices: ModelChoice[] = [
  {
    provider: 'p1',
    provider_name: 'Provider One',
    id: 'm1',
    name: 'Model One',
    context_window: 200000,
    can_reason: true,
    effort_levels: ['low', 'high'],
    default_effort: 'low',
  },
  {
    provider: 'p1',
    provider_name: 'Provider One',
    id: 'm2',
    name: 'Model Two',
    context_window: 100000,
    can_reason: false,
    effort_levels: [],
    default_effort: '',
  },
]

type PickerApi = Pick<ComposerApi, 'providers' | 'selectModel'>

// providers answers the model route's one read: the choices and the
// already ordered recent list.
function providers(list: ModelChoice[], recent: RecentModel[] = []): PickerApi['providers'] {
  return vi.fn(async () => ({ choices: list, recent }))
}

function api(overrides: Partial<PickerApi> = {}): PickerApi {
  return {
    providers: providers(choices),
    selectModel: vi.fn(async () => modelTwo),
    ...overrides,
  }
}

// deferred holds a request open so a test can decide when its answer lands.
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// storeWith seeds the bootstrap model the picker reads, the way the shell
// does, so a test can land a model_changed frame beside a route answer.
function storeWith(current: ModelInfo) {
  const store = createAppStore(memoryStorage())
  store.applyBootstrap({
    version: 't',
    working_dir: '/repo',
    current_session_id: 's1',
    sessions: [],
    model: current,
    agent_ready: true,
    permission_mode: 'normal',
    input_mode: 'code',
    lsp: {},
    mcp: {},
    agent_runs: [],
  } as unknown as Bootstrap)
  return store
}

function Harness({ pickerApi, store }: { pickerApi: PickerApi; store: ReturnType<typeof createAppStore> }) {
  const current = useStore(store, (state) => state.bootstrap?.model ?? null)
  const generation = useCallback(() => store.get().modelGeneration, [store])
  const onModel = useCallback((info: ModelInfo) => store.applyModel(info), [store])
  return current === null ? null : (
    <ModelPicker generation={generation} model={current} api={pickerApi} onModel={onModel} />
  )
}

function modelFrame(payload: ModelInfo): ParsedFrame {
  return { seq: 1, type: 'model_changed', payload }
}

function trigger(name = 'Model: Model One'): HTMLElement {
  return screen.getByRole('button', { name })
}

// focusModel moves into the provider group's checked radio, the place the
// arrows land from the search box.
function focusModel(name = 'Model One') {
  act(() => screen.getByRole('radio', { name }).focus())
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', { name: 'Search models' })
}

// catalog builds count models named Model One to Model Six, so the recent
// group's cap and order have enough rows to work with.
const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']
function catalog(count: number): ModelChoice[] {
  return Array.from({ length: count }, (_, index) => ({
    ...choices[0],
    id: `m${index + 1}`,
    name: `Model ${names[index]}`,
  }))
}

describe('ModelPicker', () => {
  it('names the model alone on its button', () => {
    expect(modelLabel(model)).toBe('Model One')
    expect(modelLabel({ ...model, effort_levels: [], think: true })).toBe('Model One')
    expect(modelLabel({ ...model, name: '', effort_levels: [], can_reason: false })).toBe('m1')
  })

  it('lists the choices by provider and switches the model', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(screen.getByRole('button', { name: 'Model: Model One' }))
    const group = await screen.findByRole('group', { name: 'Provider One' })
    expect(screen.getByRole('radio', { name: 'Model One' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Model Two' }))
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }))
    expect(group).not.toBeInTheDocument()
  })

  it('filters by name, id and provider name', async () => {
    const list: ModelChoice[] = [
      choices[0],
      choices[1],
      { ...choices[1], provider: 'p2', provider_name: 'Provider Zed', id: 'gpt', name: 'GPT' },
    ]
    render(<ModelPicker generation={noFrames} model={model} api={api({ providers: providers(list) })} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Model One' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'GPT' })).toBeNull()

    await userEvent.clear(searchBox())
    await userEvent.type(searchBox(), 'gpt')
    expect(screen.getByRole('radio', { name: 'GPT' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Model Two' })).toBeNull()

    await userEvent.clear(searchBox())
    await userEvent.type(searchBox(), 'm2')
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Model One' })).toBeNull()

    await userEvent.clear(searchBox())
    await userEvent.type(searchBox(), 'provider zed')
    expect(screen.getByRole('radio', { name: 'GPT' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Model Two' })).toBeNull()
  })

  it('says no model matches when the filter finds nothing', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await screen.findByRole('group', { name: 'Provider One' })
    await userEvent.type(searchBox(), 'zzz')
    expect(screen.getByText('No model matches.')).toBeInTheDocument()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Provider One' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Recent' })).toBeNull()
    // The line is a note, not a live region.
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('No model matches.')).not.toHaveAttribute('aria-live')
  })

  it('moves from the search box into the list with ArrowDown', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await screen.findByRole('group', { name: 'Recent' })
    expect(searchBox()).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: 'Model One (Provider One)' })).toHaveFocus()
  })

  it('chooses the first match with Enter in the search box', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    await userEvent.keyboard('{Enter}')
    expect(calls.selectModel).toHaveBeenCalledTimes(1)
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    await waitFor(() => expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' })))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // Chromium sends an Enter for the IME's choice with isComposing true;
  // picking a model on it would switch on a keystroke meant for the
  // composition.
  it('never picks a model on an Enter that closes a composition', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    fireEvent.keyDown(searchBox(), { key: 'Enter', isComposing: true })
    expect(calls.selectModel).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
  })

  // Safari sends the Enter just after compositionend, so the search box
  // keeps the end's timestamp and refuses the key inside the window.
  it('never picks a model on the Enter right after compositionend', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    const clock = vi.spyOn(performance, 'now')
    try {
      clock.mockReturnValue(1000)
      fireEvent.compositionEnd(searchBox())
      clock.mockReturnValue(1005)
      fireEvent.keyDown(searchBox(), { key: 'Enter' })
      expect(calls.selectModel).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
    } finally {
      clock.mockRestore()
    }
  })

  it('still picks a model on an Enter outside the composition window', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    const clock = vi.spyOn(performance, 'now')
    try {
      clock.mockReturnValue(1000)
      fireEvent.compositionEnd(searchBox())
      clock.mockReturnValue(1020)
      fireEvent.keyDown(searchBox(), { key: 'Enter' })
      expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    } finally {
      clock.mockRestore()
    }
  })

  it('closes without a request when Enter picks the current model', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'one')
    await userEvent.keyboard('{Enter}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lists the recent models first, with the current one forced in', async () => {
    const list = catalog(4)
    const recent: RecentModel[] = [
      { provider: 'p1', id: 'm3' },
      { provider: 'p1', id: 'm2' },
    ]
    render(<ModelPicker generation={noFrames} model={model} api={api({ providers: providers(list, recent) })} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const group = screen.getByRole('group', { name: 'Recent' })
    expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      'Model One (Provider One)',
      'Model Three (Provider One)',
      'Model Two (Provider One)',
    ])
    expect(within(group).getByRole('radio', { name: 'Model One (Provider One)' })).toBeChecked()
    // The same models still appear under their provider.
    expect(within(screen.getByRole('group', { name: 'Provider One' })).getAllByRole('radio')).toHaveLength(4)
  })

  it('keeps at most five recent models', async () => {
    const list = catalog(6)
    const recent: RecentModel[] = [
      { provider: 'p1', id: 'm2' },
      { provider: 'p1', id: 'm3' },
      { provider: 'p1', id: 'm4' },
      { provider: 'p1', id: 'm5' },
      { provider: 'p1', id: 'm6' },
    ]
    render(<ModelPicker generation={noFrames} model={model} api={api({ providers: providers(list, recent) })} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const group = screen.getByRole('group', { name: 'Recent' })
    // The current model is not in the list, so it goes first and the oldest
    // recent entry drops.
    expect(within(group).getAllByRole('radio')).toHaveLength(5)
    expect(within(group).queryByRole('radio', { name: 'Model Six (Provider One)' })).toBeNull()
    expect(within(group).getByRole('radio', { name: 'Model One (Provider One)' })).toBeChecked()
  })

  it('drops recent models the choices no longer offer', async () => {
    const recent: RecentModel[] = [
      { provider: 'p1', id: 'm2' },
      { provider: 'p9', id: 'gone' },
    ]
    render(<ModelPicker generation={noFrames} model={model} api={api({ providers: providers(choices, recent) })} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const group = screen.getByRole('group', { name: 'Recent' })
    expect(within(group).getAllByRole('radio')).toHaveLength(2)
    expect(within(group).queryByText(/gone/)).toBeNull()
  })

  // The recent list holds the current model, so a filter that matches none
  // of it hides the group and leaves the provider groups.
  it('hides the recent group when the filter leaves none of it', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'one')
    expect(within(screen.getByRole('group', { name: 'Recent' })).getAllByRole('radio')).toHaveLength(1)
    await userEvent.clear(searchBox())
    await userEvent.type(searchBox(), 'two')
    expect(screen.queryByRole('group', { name: 'Recent' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeInTheDocument()
  })

  it('resets the search and the scroll on every open', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.type(searchBox(), 'two')
    screen.getByRole('dialog', { name: 'Model' }).scrollTop = 120
    await userEvent.keyboard('{Escape}')
    await userEvent.click(trigger())
    expect(searchBox()).toHaveValue('')
    expect(screen.getByRole('dialog', { name: 'Model' }).scrollTop).toBe(0)
  })

  // The reasoning controls live in their own menu beside this one.
  it('leaves the reasoning controls out of the model menu', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await screen.findByRole('dialog', { name: 'Model' })
    expect(screen.queryByRole('group', { name: 'Reasoning effort' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'low' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Think before answering' })).toBeNull()
  })

  it('toasts a refused switch and keeps the model', async () => {
    const toasts = createToasts()
    const calls = api({
      selectModel: vi.fn(async () => Promise.reject(new HttpError(409, 'agent_busy', 'the agent is busy'))),
    })
    const onModel = vi.fn()
    render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />
      </ToastContext.Provider>,
    )
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    await waitFor(() => expect(toasts.get()[0]?.text).toBe('the agent is busy'))
    expect(onModel).not.toHaveBeenCalled()
    expect(trigger()).toHaveTextContent('Model: Model One')
    expect(screen.getByRole('radio', { name: 'Model One' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeEnabled()
  })

  it('closes on Escape and gives the focus back to its button', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    const button = screen.getByRole('button', { name: /Model:/ })
    await userEvent.click(button)
    await screen.findByRole('dialog', { name: 'Model' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('leaves an Escape that ends an IME composition to the composition', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await screen.findByRole('dialog', { name: 'Model' })
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true })
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
  })

  it('opens a labelled dialog from a button that names the panel it controls', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    const button = trigger()
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).not.toHaveAttribute('aria-controls')
    await userEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Model' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', dialog.id)
  })

  it('puts the focus in the empty search box on every open', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    expect(searchBox()).toHaveFocus()
    expect(searchBox()).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(trigger())
    expect(searchBox()).toHaveFocus()
    expect(searchBox()).toHaveValue('')
  })

  it('closes when a press lands outside it', async () => {
    render(
      <>
        <ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />
        <p>elsewhere</p>
      </>,
    )
    await userEvent.click(trigger())
    await screen.findByRole('dialog', { name: 'Model' })
    await userEvent.click(screen.getByText('elsewhere'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // The picker sits inside the composer's form: an Enter on a radio would
  // otherwise submit that form and send the draft.
  it('takes the Enter that would submit the surrounding form', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const radio = await screen.findByRole('radio', { name: 'Model One' })
    expect(fireEvent.keyDown(radio, { key: 'Enter' })).toBe(false)
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
  })

  it('reads the providers only on the first open, and again on each open', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    expect(calls.providers).not.toHaveBeenCalled()
    await userEvent.click(trigger())
    await screen.findByRole('group', { name: 'Provider One' })
    expect(calls.providers).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(trigger())
    await screen.findByRole('group', { name: 'Provider One' })
    expect(calls.providers).toHaveBeenCalledTimes(2)
  })

  it('says when no configured provider offers a model', async () => {
    const calls = api({ providers: providers([]) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    expect(await screen.findByText('No configured provider offers a model.')).toBeInTheDocument()
  })

  it('says the list failed and toasts why', async () => {
    const toasts = createToasts()
    const calls = api({
      providers: vi.fn(async () => Promise.reject(new HttpError(500, 'internal', 'the providers could not be read'))),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />
      </ToastContext.Provider>,
    )
    await userEvent.click(trigger())
    expect(await screen.findByText('The models could not be listed.')).toBeInTheDocument()
    await waitFor(() => expect(toasts.get()[0]?.text).toBe('the providers could not be read'))
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
  })

  it('aborts a read on close, and an aborted read never toasts', async () => {
    const toasts = createToasts()
    const signals: AbortSignal[] = []
    const providers = vi.fn((signal?: AbortSignal) => {
      if (signal !== undefined) {
        signals.push(signal)
      }
      return new Promise<ProviderList>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('a late failure')))
      })
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker generation={noFrames} model={model} api={api({ providers })} onModel={vi.fn()} />
      </ToastContext.Provider>,
    )
    await userEvent.click(trigger())
    await waitFor(() => expect(signals).toHaveLength(1))
    await userEvent.keyboard('{Escape}')
    expect(signals[0].aborted).toBe(true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(toasts.get()).toEqual([])
    expect(screen.queryByText('The models could not be listed.')).toBeNull()
    await userEvent.click(trigger())
    await waitFor(() => expect(signals).toHaveLength(2))
  })

  it('aborts a read when the picker goes away, and never toasts for it', async () => {
    const toasts = createToasts()
    const signals: AbortSignal[] = []
    const providers = vi.fn((signal?: AbortSignal) => {
      if (signal !== undefined) {
        signals.push(signal)
      }
      return new Promise<ProviderList>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('a late failure')))
      })
    })
    const view = render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker generation={noFrames} model={model} api={api({ providers })} onModel={vi.fn()} />
      </ToastContext.Provider>,
    )
    await userEvent.click(trigger())
    await waitFor(() => expect(signals).toHaveLength(1))
    view.unmount()
    expect(signals[0].aborted).toBe(true)
    await act(async () => {
      await Promise.resolve()
    })
    expect(toasts.get()).toEqual([])
  })

  // The radios are controlled by the model the gateway reports, so without
  // an optimistic check a click would snap back until the answer lands.
  // The click draws its choice checked while the request is in flight.
  it('draws the chosen model checked while the switch is in flight', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Model One' })).not.toBeChecked()
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(onModel).toHaveBeenCalledWith(modelTwo))
  })

  it('puts the model radio back when the switch is refused', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const toasts = createToasts()
    render(
      <ToastContext.Provider value={toasts}>
        <ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />
      </ToastContext.Provider>,
    )
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeChecked()
    await act(async () => {
      gate.reject(new Error('the switch was refused'))
    })
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toBeChecked())
    expect(screen.getByRole('radio', { name: 'Model Two' })).not.toBeChecked()
  })

  it('holds every change while a switch is in flight', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    expect(screen.getByRole('radio', { name: 'Model One' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'Model One' }))
    expect(calls.selectModel).toHaveBeenCalledTimes(1)
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(onModel).toHaveBeenCalledWith(modelTwo))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the focus on a control it disables with aria-disabled while it settles', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const two = await screen.findByRole('radio', { name: 'Model Two' })
    await userEvent.click(two)
    expect(two).toBeEnabled()
    expect(two).toHaveAttribute('aria-disabled', 'true')
    expect(two).toHaveFocus()
    await act(async () => {
      gate.resolve(modelTwo)
    })
  })

  it('walks a radio group with the arrows without switching the model', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    focusModel()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: 'Model Two' })).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeChecked()
    expect(calls.selectModel).not.toHaveBeenCalled()
  })

  it('commits the model the arrows moved to with Enter', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    focusModel()
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }))
  })

  it('commits the model the arrows moved to with Space', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    focusModel()
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    await userEvent.keyboard(' ')
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
  })

  it('commits the model the arrows moved to with a click', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    focusModel()
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: 'Model Two' }))
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
  })

  // Chromium runs its microtask checkpoint before the keydown's default
  // action dispatches the radio change, and the keyup comes after it.
  it('ignores the radio change Chromium dispatches before the arrow keyup', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const one = await screen.findByRole('radio', { name: 'Model One' })
    const two = screen.getByRole('radio', { name: 'Model Two' })
    focusModel()
    expect(one).toHaveFocus()
    fireEvent.keyDown(one, { key: 'ArrowDown' })
    await act(async () => {
      await Promise.resolve()
    })
    fireEvent.click(two)
    fireEvent.keyUp(two, { key: 'ArrowDown' })
    expect(calls.selectModel).not.toHaveBeenCalled()
  })

  it('keeps providers that share a name apart by their id', async () => {
    const shared: ModelChoice[] = [
      { ...choices[0], provider: 'p1', provider_name: 'Shared' },
      { ...choices[0], provider: 'p2', provider_name: 'Shared', id: 'm2', name: 'Model Two' },
    ]
    render(
      <ModelPicker
        generation={noFrames}
        model={model}
        api={api({ providers: providers(shared) })}
        onModel={vi.fn()}
      />,
    )
    await userEvent.click(trigger())
    const groups = await screen.findAllByRole('group', { name: 'Shared' })
    expect(groups).toHaveLength(2)
    expect(within(groups[0]).getByRole('radio', { name: 'Model One' })).toBeChecked()
    expect(within(groups[1]).getByRole('radio', { name: 'Model Two' })).not.toBeChecked()
  })

  it('closes when the focus leaves the picker, without taking it back', async () => {
    render(
      <>
        <ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />
        <input aria-label="elsewhere" />
      </>,
    )
    await userEvent.click(trigger())
    expect(searchBox()).toHaveFocus()
    const elsewhere = screen.getByRole('textbox', { name: 'elsewhere' })
    act(() => elsewhere.focus())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(elsewhere).toHaveFocus()
  })

  it('gives a late success the trigger back when the panel still has the focus', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    expect(screen.getByRole('radio', { name: 'Model Two' })).toHaveFocus()
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(trigger()).toHaveFocus()
  })

  it('gives a late success the trigger back when the body took the focus', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    expect(document.activeElement).toBe(document.body)
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(trigger()).toHaveFocus()
  })

  it('leaves a late success alone when the panel is closed and the focus is elsewhere', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    render(
      <>
        <ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />
        <input aria-label="elsewhere" />
      </>,
    )
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    const elsewhere = screen.getByRole('textbox', { name: 'elsewhere' })
    act(() => elsewhere.focus())
    await act(async () => {
      gate.resolve(modelTwo)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(elsewhere).toHaveFocus()
  })

  it('drops a route answer a newer model frame has overtaken', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const store = storeWith(model)
    render(<Harness pickerApi={calls} store={store} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    act(() => store.applyFrame(modelFrame(modelTwo)))
    act(() => store.applyFrame(modelFrame(modelThree)))
    expect(trigger('Model: Model Three')).toBeInTheDocument()
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(trigger('Model: Model Three')).toBeInTheDocument()
    expect(store.get().bootstrap?.model).toEqual(modelThree)
  })

  it('takes a model_changed frame that lands before the switch answer', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const store = storeWith(model)
    render(<Harness pickerApi={calls} store={store} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    act(() => store.applyFrame(modelFrame(modelTwo)))
    expect(trigger('Model: Model Two')).toBeInTheDocument()
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(trigger('Model: Model Two')).toBeInTheDocument()
    expect(store.get().bootstrap?.model).toEqual(modelTwo)
  })

  it('takes a model_changed frame that lands after the switch answer', async () => {
    const calls = api()
    const store = storeWith(model)
    render(<Harness pickerApi={calls} store={store} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    await waitFor(() => expect(trigger('Model: Model Two')).toBeInTheDocument())
    act(() => store.applyFrame(modelFrame(modelTwo)))
    expect(trigger('Model: Model Two')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(store.get().bootstrap?.model).toEqual(modelTwo)
  })

  it('keeps one pair of document listeners per open under StrictMode', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const live = (type: string) =>
      add.mock.calls.filter(([name]) => name === type).length -
      remove.mock.calls.filter(([name]) => name === type).length
    try {
      const view = render(
        <StrictMode>
          <ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />
        </StrictMode>,
      )
      await userEvent.click(trigger())
      await screen.findByRole('dialog', { name: 'Model' })
      expect([live('keydown'), live('pointerdown')]).toEqual([1, 1])
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect([live('keydown'), live('pointerdown')]).toEqual([0, 0])
      await userEvent.click(trigger())
      await screen.findByRole('dialog', { name: 'Model' })
      view.unmount()
      expect([live('keydown'), live('pointerdown')]).toEqual([0, 0])
    } finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it('offers to sign in to a provider from the panel', async () => {
    const onSignIn = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} onSignIn={onSignIn} />)
    const button = screen.getByRole('button', { name: 'Model: Model One' })
    await userEvent.click(button)
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in to a provider…' }))
    expect(onSignIn).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: 'Model' })).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('offers no sign-in row without an onSignIn', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await screen.findByRole('dialog', { name: 'Model' })
    expect(screen.queryByRole('button', { name: 'Sign in to a provider…' })).toBeNull()
  })
})
