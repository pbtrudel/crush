import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../api/http'
import type { Bootstrap, ModelInfo, ParsedFrame } from '../api/wire'
import { memoryStorage } from '../app/storage'
import { ToastContext, createToasts } from '../app/toasts'
import { createAppStore } from '../store/app'
import { useStore } from '../store/store'
import type { ComposerApi } from './api'
import ReasoningPicker, { reasoningLabel } from './ReasoningPicker'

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

// thinkOnly reasons without levels: its only control is the think switch.
const thinkOnly: ModelInfo = { ...model, effort_levels: [], reasoning_effort: '' }
// plain cannot reason: the picker draws nothing for it.
const plain: ModelInfo = { ...thinkOnly, can_reason: false }

// noFrames stands in for a store whose model no frame has changed.
const noFrames = () => 0

type PickerApi = Pick<ComposerApi, 'setReasoning'>

function api(overrides: Partial<PickerApi> = {}): PickerApi {
  return {
    setReasoning: vi.fn(async (change: { effort: string } | { think: boolean }) => ({
      ...model,
      reasoning_effort: 'effort' in change ? change.effort : model.reasoning_effort,
      think: 'think' in change ? change.think : model.think,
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
// does, so a test can land a model_changed frame under the picker.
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
    <ReasoningPicker generation={generation} model={current} api={pickerApi} onModel={onModel} />
  )
}

function modelFrame(payload: ModelInfo): ParsedFrame {
  return { seq: 1, type: 'model_changed', payload }
}

function trigger(name = 'Effort: low'): HTMLElement {
  return screen.getByRole('button', { name })
}

async function open(name = 'Effort: low') {
  await userEvent.click(trigger(name))
  return screen.findByRole('dialog', { name: 'Reasoning' })
}

describe('ReasoningPicker', () => {
  it('names the current effort on its button', () => {
    expect(reasoningLabel(model)).toBe('Effort: low')
    expect(reasoningLabel({ ...model, reasoning_effort: '' })).toBe('Effort')
  })

  it('names the think switch on its button', () => {
    expect(reasoningLabel(thinkOnly)).toBe('Thinking: off')
    expect(reasoningLabel({ ...thinkOnly, think: true })).toBe('Thinking: on')
  })

  it('draws no button for a model that cannot reason', () => {
    render(<ReasoningPicker generation={noFrames} model={plain} api={api()} onModel={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('lists the effort levels with the current one checked', async () => {
    render(<ReasoningPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    await open()
    expect(screen.getByRole('group', { name: 'Reasoning effort' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'low' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'high' })).not.toBeChecked()
  })

  it('changes the effort once', async () => {
    const calls = api()
    const onModel = vi.fn()
    render(<ReasoningPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'high' }))
    expect(calls.setReasoning).toHaveBeenCalledTimes(1)
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
    expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ reasoning_effort: 'high' }))
  })

  // Choosing what is already the effort changes nothing.
  it('changes nothing when the current effort is chosen', async () => {
    const calls = api()
    render(<ReasoningPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'low' }))
    expect(calls.setReasoning).not.toHaveBeenCalled()
    act(() => screen.getByRole('radio', { name: 'low' }).focus())
    await userEvent.keyboard('{Enter}')
    expect(calls.setReasoning).not.toHaveBeenCalled()
  })

  it('toggles think for a model that reasons without levels', async () => {
    const calls = api()
    render(<ReasoningPicker generation={noFrames} model={thinkOnly} api={calls} onModel={vi.fn()} />)
    await open('Thinking: off')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Think before answering' }))
    expect(calls.setReasoning).toHaveBeenCalledWith({ think: true })
  })

  it('toggles think with Enter', async () => {
    const calls = api()
    render(<ReasoningPicker generation={noFrames} model={thinkOnly} api={calls} onModel={vi.fn()} />)
    await open('Thinking: off')
    const think = screen.getByRole('checkbox', { name: 'Think before answering' })
    await waitFor(() => expect(think).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    expect(calls.setReasoning).toHaveBeenCalledWith({ think: true })
  })

  it('moves through the levels with the arrows without choosing', async () => {
    const calls = api()
    render(<ReasoningPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />)
    await open()
    await waitFor(() => expect(screen.getByRole('radio', { name: 'low' })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    const high = screen.getByRole('radio', { name: 'high' })
    expect(high).toHaveFocus()
    expect(high).toBeChecked()
    expect(calls.setReasoning).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    expect(calls.setReasoning).toHaveBeenCalledWith({ effort: 'high' })
  })

  it('closes on Escape and gives the focus back to its button', async () => {
    render(<ReasoningPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />)
    const button = trigger()
    await userEvent.click(button)
    await screen.findByRole('dialog', { name: 'Reasoning' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('closes when a press lands outside it', async () => {
    render(
      <>
        <ReasoningPicker generation={noFrames} model={model} api={api()} onModel={vi.fn()} />
        <p>elsewhere</p>
      </>,
    )
    await open()
    await userEvent.click(screen.getByText('elsewhere'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('draws the chosen level checked while the change is in flight', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ setReasoning: vi.fn(() => gate.promise) })
    const onModel = vi.fn()
    render(<ReasoningPicker generation={noFrames} model={model} api={calls} onModel={onModel} />)
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'high' }))
    expect(screen.getByRole('radio', { name: 'high' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'low' })).not.toBeChecked()
    expect(screen.getByRole('radio', { name: 'high' })).toHaveAttribute('aria-disabled', 'true')
    // A second press while the request is in flight reaches nothing.
    fireEvent.click(screen.getByRole('radio', { name: 'low' }))
    expect(calls.setReasoning).toHaveBeenCalledTimes(1)
    await act(async () => {
      gate.resolve({ ...model, reasoning_effort: 'high' })
    })
    await waitFor(() => expect(onModel).toHaveBeenCalledWith(expect.objectContaining({ reasoning_effort: 'high' })))
    expect(screen.getByRole('dialog', { name: 'Reasoning' })).toBeInTheDocument()
  })

  it('toasts a refused change and keeps the effort', async () => {
    const toasts = createToasts()
    const calls = api({
      setReasoning: vi.fn(async () => Promise.reject(new HttpError(409, 'agent_busy', 'the agent is busy'))),
    })
    const onModel = vi.fn()
    render(
      <ToastContext.Provider value={toasts}>
        <ReasoningPicker generation={noFrames} model={model} api={calls} onModel={onModel} />
      </ToastContext.Provider>,
    )
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'high' }))
    await waitFor(() => expect(toasts.get()[0]?.text).toBe('the agent is busy'))
    expect(onModel).not.toHaveBeenCalled()
    expect(trigger()).toHaveTextContent('Effort: low')
    expect(screen.getByRole('radio', { name: 'low' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'high' })).toBeEnabled()
  })

  // An abort is the caller's own doing and is not news.
  it('says nothing when the caller aborts the change', async () => {
    const toasts = createToasts()
    const calls = api({
      setReasoning: vi.fn(async () => Promise.reject(new DOMException('stop', 'AbortError'))),
    })
    render(
      <ToastContext.Provider value={toasts}>
        <ReasoningPicker generation={noFrames} model={model} api={calls} onModel={vi.fn()} />
      </ToastContext.Provider>,
    )
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'high' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'low' })).toBeChecked())
    expect(toasts.get()).toEqual([])
  })

  it('drops a reasoning answer a model frame has overtaken', async () => {
    const gate = deferred<ModelInfo>()
    const calls = api({ setReasoning: vi.fn(() => gate.promise) })
    const store = storeWith(model)
    render(<Harness pickerApi={calls} store={store} />)
    await open()
    await userEvent.click(screen.getByRole('radio', { name: 'high' }))
    act(() => store.applyFrame(modelFrame({ ...plain, id: 'm2', name: 'Model Two' })))
    expect(screen.queryByRole('button', { name: /Effort|Thinking/ })).toBeNull()
    await act(async () => {
      gate.resolve({ ...model, reasoning_effort: 'high' })
    })
    expect(store.get().bootstrap?.model).toEqual(expect.objectContaining({ id: 'm2' }))
  })

  it('hides the button when a model change takes reasoning away', async () => {
    const store = storeWith(model)
    render(<Harness pickerApi={api()} store={store} />)
    expect(trigger()).toBeInTheDocument()
    act(() => store.applyFrame(modelFrame({ ...plain, id: 'm2', name: 'Model Two' })))
    expect(screen.queryByRole('button', { name: /Effort|Thinking/ })).toBeNull()
  })
})
