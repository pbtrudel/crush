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
import type { ComposerApi, ModelChoice } from './api'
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

// modelTwo is what the switch route answers: a model with no reasoning
// levels, so its label carries no effort.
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

type PickerApi = Pick<ComposerApi, 'providers' | 'selectModel' | 'setReasoning'>

function api(overrides: Partial<PickerApi> = {}): PickerApi {
  return {
    providers: vi.fn(async () => choices),
    selectModel: vi.fn(async () => modelTwo),
    setReasoning: vi.fn(async (change: { effort: string } | { think: boolean }) => ({
      ...model,
      reasoning_effort: 'effort' in change ? change.effort : model.reasoning_effort,
    })),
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

function trigger(name = 'Model: Model One · low'): HTMLElement {
  return screen.getByRole('button', { name })
}

describe('ModelPicker', () => {
  it('names the model and its effort on its button', () => {
    expect(modelLabel(model)).toBe('Model One · low')
    expect(modelLabel({ ...model, effort_levels: [], think: true })).toBe('Model One · thinking')
    expect(modelLabel({ ...model, name: '', effort_levels: [], can_reason: false })).toBe('m1')
  })

  it('lists the choices by provider and switches the model', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(screen.getByRole('button', { name: 'Model: Model One · low' }))
    const group = await screen.findByRole('group', { name: 'Provider One' })
    expect(screen.getByRole('radio', { name: 'Model One' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Model Two' }))
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'm2' }))
    expect(group).not.toBeInTheDocument()
  })

  it('sets the reasoning effort the model offers', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'high' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ reasoning_effort: 'high' }))
  })

  it('offers the think switch for a model that reasons without levels', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={{ ...model, effort_levels: [] }} api={calls} onModel={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: /Model:/ }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Think before answering' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ think: true })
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
    expect(trigger()).toHaveTextContent('Model: Model One · low')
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

  it('puts the focus on the checked model radio when the panel opens', async () => {
    render(<ModelPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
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
    const calls = api({ providers: vi.fn(async () => []) })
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
      return new Promise<ModelChoice[]>((_resolve, reject) => {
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
      return new Promise<ModelChoice[]>((_resolve, reject) => {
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

  it('draws the chosen effort checked while the change is in flight', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ setReasoning: vi.fn(() => gate.promise) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'high' }))
    expect(screen.getByRole('radio', { name: 'high' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'low' })).not.toBeChecked()
    await act(async () => {
      gate.resolve({ ...model, reasoning_effort: 'high' })
    })
  })

  it('holds every change while a switch is in flight', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ selectModel: vi.fn(() => gate.promise) })
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'Model Two' }))
    expect(screen.getByRole('radio', { name: 'Model One' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('radio', { name: 'high' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'high' }))
    expect(calls.selectModel).toHaveBeenCalledTimes(1)
    expect(calls.setReasoning).not.toHaveBeenCalled()
    await act(async () => {
      gate.resolve(modelTwo)
    })
    await waitFor(() => expect(onModel).toHaveBeenCalledWith(modelTwo))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the focus on a control it disables with aria-disabled while it settles', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ setReasoning: vi.fn(() => gate.promise) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const high = await screen.findByRole('radio', { name: 'high' })
    await userEvent.click(high)
    expect(high).toBeEnabled()
    expect(high).toHaveAttribute('aria-disabled', 'true')
    expect(high).toHaveFocus()
    await act(async () => {
      gate.resolve({ ...model, reasoning_effort: 'high' })
    })
  })

  it('walks a radio group with the arrows without switching the model', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: 'Model Two' })).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Model Two' })).toBeChecked()
    expect(calls.selectModel).not.toHaveBeenCalled()
    expect(calls.setReasoning).not.toHaveBeenCalled()
  })

  it('commits the model the arrows moved to with Enter', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await userEvent.click(trigger())
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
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
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    await userEvent.keyboard(' ')
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
  })

  it('commits the model the arrows moved to with a click', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: 'Model Two' }))
    expect(calls.selectModel).toHaveBeenCalledWith('p1', 'm2')
  })

  it('walks the effort group with the arrows without changing the effort', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const low = await screen.findByRole('radio', { name: 'low' })
    expect(low).toBeChecked()
    act(() => low.focus())
    await userEvent.keyboard('{ArrowDown}')
    const high = screen.getByRole('radio', { name: 'high' })
    expect(high).toHaveFocus()
    expect(high).toBeChecked()
    expect(calls.setReasoning).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
  })

  // An arrow that moves nothing (a one-model list) must not leave its flag
  // set for the next, keyless change.
  it('does not let an arrow that moved nothing swallow a later click', async () => {
    const calls = api({ providers: vi.fn(async () => [choices[0]]) })
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.selectModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'high' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
  })

  // Chromium runs its microtask checkpoint before the keydown's default
  // action dispatches the radio change, and the keyup comes after it.
  it('ignores the radio change Chromium dispatches before the arrow keyup', async () => {
    const calls = api()
    render(<ModelPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await userEvent.click(trigger())
    const one = await screen.findByRole('radio', { name: 'Model One' })
    const two = screen.getByRole('radio', { name: 'Model Two' })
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
        api={api({ providers: vi.fn(async () => shared) })}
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
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Model One' })).toHaveFocus())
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

  it('drops a reasoning answer a model frame has overtaken', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ setReasoning: vi.fn(() => gate.promise) })
    const store = storeWith(model)
    render(<Harness pickerApi={calls} store={store} />)
    await userEvent.click(trigger())
    await userEvent.click(await screen.findByRole('radio', { name: 'high' }))
    act(() => store.applyFrame(modelFrame(modelTwo)))
    expect(trigger('Model: Model Two')).toBeInTheDocument()
    await act(async () => {
      gate.resolve({ ...model, reasoning_effort: 'high' })
    })
    expect(store.get().bootstrap?.model).toEqual(modelTwo)
    expect(trigger('Model: Model Two')).toBeInTheDocument()
    // A reasoning change leaves the panel open; the stale answer changes
    // nothing.
    expect(screen.getByRole('dialog', { name: 'Model' })).toBeInTheDocument()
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
    const button = screen.getByRole('button', { name: 'Model: Model One · low' })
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
