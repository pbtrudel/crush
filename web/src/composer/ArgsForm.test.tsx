import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ArgsForm from './ArgsForm'

const request = (run = vi.fn(async () => undefined)) => ({
  title: '/user:fix',
  args: [
    { id: 'FILE', title: 'File', description: 'The file to fix', required: true },
    { id: 'NOTE', title: 'Note', description: '', required: false },
  ],
  run,
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ArgsForm', () => {
  it('names its fields, focuses the first and runs with the values', async () => {
    const run = vi.fn(async () => undefined)
    const onDone = vi.fn()
    render(<ArgsForm request={request(run)} onDone={onDone} />)
    expect(screen.getByRole('form', { name: 'Arguments for /user:fix' })).toBeInTheDocument()
    const file = screen.getByRole('textbox', { name: 'File (required)' })
    expect(file).toHaveFocus()
    expect(file).toHaveAccessibleDescription('The file to fix')
    await userEvent.type(file, 'parser.go')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(run).toHaveBeenCalledWith({ FILE: 'parser.go', NOTE: '' })
    expect(onDone).toHaveBeenCalled()
  })

  it('refuses a blank required argument', async () => {
    const run = vi.fn(async () => undefined)
    render(<ArgsForm request={request(run)} onDone={vi.fn()} />)
    const file = screen.getByRole('textbox', { name: 'File (required)' })
    await userEvent.type(file, '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(run).not.toHaveBeenCalled()
    expect(screen.getByText('File is required')).toBeInTheDocument()
    expect(file).toHaveAttribute('aria-invalid', 'true')
    expect(file).toHaveAccessibleDescription('The file to fix File is required')
    expect(file).toHaveFocus()
  })

  it('runs on Enter', async () => {
    const run = vi.fn(async () => undefined)
    const onDone = vi.fn()
    render(<ArgsForm request={request(run)} onDone={onDone} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'File (required)' }), 'parser.go{Enter}')
    expect(run).toHaveBeenCalledWith({ FILE: 'parser.go', NOTE: '' })
    expect(onDone).toHaveBeenCalled()
  })

  it('never runs an Enter that closes a composition', () => {
    const run = vi.fn(async () => undefined)
    render(<ArgsForm request={request(run)} onDone={vi.fn()} />)
    const file = screen.getByRole('textbox', { name: 'File (required)' })
    const clock = vi.spyOn(performance, 'now')
    try {
      clock.mockReturnValue(1000)
      fireEvent.compositionEnd(file)
      clock.mockReturnValue(1005)
      fireEvent.keyDown(file, { key: 'Enter' })
      expect(run).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it('starts from the values a refused run came back with', async () => {
    const run = vi.fn(async () => undefined)
    render(
      <ArgsForm
        request={{ ...request(run), initial: { FILE: 'parser.go', NOTE: 'keep me' } }}
        onDone={vi.fn()}
      />,
    )
    expect(screen.getByRole('textbox', { name: 'File (required)' })).toHaveValue('parser.go')
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('keep me')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(run).toHaveBeenCalledWith({ FILE: 'parser.go', NOTE: 'keep me' })
  })

  it('cancels on Escape', async () => {
    const onDone = vi.fn()
    render(<ArgsForm request={request()} onDone={onDone} />)
    await userEvent.keyboard('{Escape}')
    expect(onDone).toHaveBeenCalled()
  })

  it('adds no live region of its own', () => {
    const { container } = render(<ArgsForm request={request()} onDone={vi.fn()} />)
    expect(container.querySelector('[aria-live]')).toBeNull()
  })
})
