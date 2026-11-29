import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { QuestionBatch } from '../api/wire'
import type { QuestionAnswer } from './api'
import { QuestionCard } from './QuestionCard'
import { initialProgress, type QuestionProgress } from './questions'

const flavor: QuestionBatch = {
  id: 'b1',
  session_id: 's1',
  tool_call_id: 'tc1',
  questions: [
    {
      id: 'flavor',
      type: 'single_choice',
      label: '',
      question: 'Which theme should the hologram use?',
      description: 'Pick one; the agent continues with your choice.',
      choices: [
        { id: 'cyan', label: 'Cyan', description: '' },
        { id: 'magenta', label: 'Magenta', description: 'The bright one' },
      ],
    },
  ],
  confirm_title: '',
  confirm_description: '',
  root_session_id: 's1',
}

const survey: QuestionBatch = {
  ...flavor,
  id: 'b2',
  questions: [
    {
      id: 'parts',
      type: 'multi_choice',
      label: 'Scope',
      question: 'Which packages?',
      description: '',
      choices: [
        { id: 'lexer', label: 'lexer', description: '' },
        { id: 'parser', label: 'parser', description: '' },
      ],
    },
    { id: 'why', type: 'free_text', label: '', question: 'Why now?', description: '', choices: [] },
  ],
  confirm_title: 'Send the answers?',
  confirm_description: 'The agent starts the port with them.',
}

function Harness({
  batch,
  onSubmit = vi.fn(async (_answers: QuestionAnswer[]) => undefined),
  onDismiss = vi.fn(async () => undefined),
  start,
}: {
  batch: QuestionBatch
  onSubmit?: (answers: QuestionAnswer[]) => Promise<void>
  onDismiss?: () => Promise<void>
  start?: QuestionProgress
}) {
  const [progress, setProgress] = useState(start ?? initialProgress(batch))
  return <QuestionCard batch={batch} progress={progress} onProgress={setProgress} onSubmit={onSubmit} onDismiss={onDismiss} />
}

// The card ignores card keys and submitting clicks for 600 ms after it
// appears and after the last printable key on it (Rulings M4 and M16). The
// clock is mocked, so no test sleeps through a window.
let clock = 0
function tick(ms: number): void {
  clock += ms
}

beforeEach(() => {
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('QuestionCard', () => {
  it('sends the picked choice', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    expect(screen.getByRole('heading', { name: 'Which theme should the hologram use?' })).toBeInTheDocument()
    expect(screen.getByText('Pick one; the agent continues with your choice.')).toBeInTheDocument()
    const submit = screen.getByRole('button', { name: 'Submit' })
    expect(submit).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(submit)
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: /Magenta/ }))
    tick(600)
    await userEvent.click(submit)
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', selected_ids: ['magenta'] }])
  })

  it('takes a typed answer instead of a choice', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    tick(600)
    await userEvent.type(screen.getByRole('textbox', { name: 'Another answer' }), 'Amber{Enter}')
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', fill_in_text: 'Amber' }])
  })

  it('walks a batch, then confirms it', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={survey} onSubmit={onSubmit} />)
    tick(600)
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('Scope')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'parser' }))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Your answer' }), 'The release is close{Enter}')
    expect(screen.getByRole('heading', { name: 'Send the answers?' })).toBeInTheDocument()
    expect(screen.getByText('The agent starts the port with them.')).toBeInTheDocument()
    expect(screen.getByText('lexer, parser')).toBeInTheDocument()
    expect(screen.getByText('Review')).toBeInTheDocument()
    expect(screen.queryByText('2 / 2')).toBeNull()
    // The review holds its Submit for its own window.
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledWith([
      { question_id: 'parts', selected_ids: ['lexer', 'parser'] },
      { question_id: 'why', fill_in_text: 'The release is close' },
    ])
  })

  it('skips a question with its id alone', async () => {
    const onSubmit = vi.fn(async () => undefined)
    render(<Harness batch={survey} onSubmit={onSubmit} />)
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(screen.getAllByText('Skipped')).toHaveLength(2)
    tick(600)
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'parts' }, { question_id: 'why' }])
  })

  it('opens where the person left off', () => {
    render(
      <Harness
        batch={survey}
        start={{
          index: 1,
          drafts: [
            { selected: ['lexer'], text: '', yes: null, skipped: false },
            { selected: [], text: 'Soon', yes: null, skipped: false },
          ],
        }}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Why now?' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('Soon')
  })

  it('dismisses the batch on Escape and from its button', async () => {
    const onDismiss = vi.fn(async () => undefined)
    const { unmount } = render(<Harness batch={flavor} onDismiss={onDismiss} />)
    tick(600)
    fireEvent.keyDown(screen.getByRole('region', { name: 'Which theme should the hologram use?' }), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    // A dismiss that went through holds the card until the dock removes it.
    fireEvent.keyDown(screen.getByRole('region', { name: 'Which theme should the hologram use?' }), { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    unmount()
    render(<Harness batch={flavor} onDismiss={onDismiss} />)
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss the questions' }))
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('lets the person submit again after a failure', async () => {
    let fail: (cause: unknown) => void = () => undefined
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        }),
    )
    render(<Harness batch={flavor} onSubmit={onSubmit} />)
    tick(600)
    await userEvent.click(screen.getByRole('radio', { name: /Cyan/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => {
      fail(new Error('refused'))
    })
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('renders a hostile question as text', () => {
    const { container } = render(
      <Harness batch={{ ...flavor, questions: [{ ...flavor.questions[0], question: '<img src=x onerror=alert(1)>' }] }} />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('heading', { name: '<img src=x onerror=alert(1)>' })).toBeInTheDocument()
  })

  describe('reflex', () => {
    it('ignores Escape for 600 ms after it appears', () => {
      const onDismiss = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onDismiss={onDismiss} />)
      const card = screen.getByRole('region', { name: 'Which theme should the hologram use?' })
      fireEvent.keyDown(card, { key: 'Escape' })
      tick(599)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).not.toHaveBeenCalled()
      tick(1)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
    })

    it('ignores Escape for 600 ms after a character is typed on the card', async () => {
      const onDismiss = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onDismiss={onDismiss} />)
      const card = screen.getByRole('region', { name: 'Which theme should the hologram use?' })
      tick(1000)
      await userEvent.type(screen.getByRole('textbox', { name: 'Another answer' }), 'x')
      fireEvent.keyDown(card, { key: 'Escape' })
      tick(599)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).not.toHaveBeenCalled()
      tick(1)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
    })

    it('ignores a held Escape', () => {
      const onDismiss = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onDismiss={onDismiss} />)
      tick(600)
      fireEvent.keyDown(screen.getByRole('region', { name: 'Which theme should the hologram use?' }), {
        key: 'Escape',
        repeat: true,
      })
      expect(onDismiss).not.toHaveBeenCalled()
    })

    it('ignores an Escape that ends an IME composition', () => {
      const onDismiss = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onDismiss={onDismiss} />)
      const card = screen.getByRole('region', { name: 'Which theme should the hologram use?' })
      const field = screen.getByRole('textbox', { name: 'Another answer' })
      tick(600)
      fireEvent.compositionStart(field)
      fireEvent.compositionEnd(field)
      // Safari sends the committing key after compositionend.
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).not.toHaveBeenCalled()
      tick(10)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
    })

    it('ignores an Enter that commits a composition', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onSubmit={onSubmit} />)
      tick(600)
      const field = screen.getByRole('textbox', { name: 'Another answer' })
      await userEvent.type(field, 'Amber')
      fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
      fireEvent.compositionStart(field)
      fireEvent.compositionEnd(field)
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onSubmit).not.toHaveBeenCalled()
      tick(10)
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', fill_in_text: 'Amber' }])
    })

    // Ruling M17: a field Enter honours the mount window and the repeat
    // guard, but not the printable-key restart, so typing then Enter works.
    it('holds a field Enter until 600 ms after the card appears', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onSubmit={onSubmit} />)
      const field = screen.getByRole('textbox', { name: 'Another answer' })
      await userEvent.type(field, 'Amber')
      fireEvent.keyDown(field, { key: 'Enter' })
      tick(599)
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onSubmit).not.toHaveBeenCalled()
      tick(1)
      fireEvent.keyDown(field, { key: 'Enter' })
      expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', fill_in_text: 'Amber' }])
    })

    it('does not advance on a held Enter in a field', async () => {
      render(<Harness batch={survey} />)
      tick(600)
      await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Another answer' }), { key: 'Enter', repeat: true })
      expect(screen.getByText('1 / 2')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Which packages?' })).toBeInTheDocument()
    })

    it('swallows a button Enter and Space inside the window', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onSubmit={onSubmit} />)
      await userEvent.click(screen.getByRole('radio', { name: /Cyan/ }))
      const submit = screen.getByRole('button', { name: 'Submit' })
      submit.focus()
      expect(fireEvent.keyDown(submit, { key: 'Enter' })).toBe(false)
      expect(fireEvent.keyDown(submit, { key: ' ', repeat: true })).toBe(false)
      expect(onSubmit).not.toHaveBeenCalled()
      tick(600)
      await userEvent.keyboard('{Enter}')
      expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', selected_ids: ['cyan'] }])
    })

    it('refuses a submit click for 600 ms after it appears', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onSubmit={onSubmit} />)
      await userEvent.click(screen.getByRole('radio', { name: /Cyan/ }))
      const submit = screen.getByRole('button', { name: 'Submit' })
      fireEvent.click(submit)
      expect(onSubmit).not.toHaveBeenCalled()
      tick(600)
      fireEvent.click(submit)
      expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', selected_ids: ['cyan'] }])
    })

    it('refuses a Next click on the last page until the window passes', async () => {
      render(<Harness batch={survey} />)
      await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('heading', { name: 'Why now?' })).toBeInTheDocument()
      await userEvent.type(screen.getByRole('textbox', { name: 'Your answer' }), 'Soon')
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('heading', { name: 'Why now?' })).toBeInTheDocument()
      tick(600)
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('heading', { name: 'Send the answers?' })).toBeInTheDocument()
    })

    // A second click of a double click on the last page's Next lands where
    // Submit now is; the review's own window must hold that click too.
    it('restarts the click window when the confirm step appears', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(<Harness batch={survey} onSubmit={onSubmit} />)
      tick(600)
      await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      await userEvent.type(screen.getByRole('textbox', { name: 'Your answer' }), 'Soon')
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('heading', { name: 'Send the answers?' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(onSubmit).not.toHaveBeenCalled()
      tick(599)
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(onSubmit).not.toHaveBeenCalled()
      tick(1)
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('takes a Skip at once', async () => {
      render(<Harness batch={survey} />)
      await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
      expect(screen.getByRole('heading', { name: 'Why now?' })).toBeInTheDocument()
    })

    it('takes a Dismiss at once', async () => {
      const onDismiss = vi.fn(async () => undefined)
      render(<Harness batch={flavor} onDismiss={onDismiss} />)
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss the questions' }))
      expect(onDismiss).toHaveBeenCalledTimes(1)
    })

    it('restarts the window on a new batch id', () => {
      const onDismiss = vi.fn(async () => undefined)
      const progress = initialProgress(flavor)
      const { rerender } = render(
        <QuestionCard batch={flavor} progress={progress} onProgress={vi.fn()} onSubmit={vi.fn()} onDismiss={onDismiss} />,
      )
      const card = screen.getByRole('region', { name: 'Which theme should the hologram use?' })
      tick(600)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
      // A frame replaces the batch object alone: nothing resets.
      rerender(
        <QuestionCard
          batch={{ ...flavor }}
          progress={progress}
          onProgress={vi.fn()}
          onSubmit={vi.fn()}
          onDismiss={onDismiss}
        />,
      )
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
      // A new batch starts the card and its window over.
      rerender(
        <QuestionCard
          batch={{ ...flavor, id: 'b9' }}
          progress={progress}
          onProgress={vi.fn()}
          onSubmit={vi.fn()}
          onDismiss={onDismiss}
        />,
      )
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(1)
      tick(600)
      fireEvent.keyDown(card, { key: 'Escape' })
      expect(onDismiss).toHaveBeenCalledTimes(2)
    })
  })

  describe('focus and labels', () => {
    it('moves focus to the first control of the next page', async () => {
      render(<Harness batch={survey} />)
      tick(600)
      await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveFocus()
    })

    it('prefers the checked choice when a page comes back', async () => {
      render(<Harness batch={survey} />)
      await userEvent.click(screen.getByRole('checkbox', { name: 'parser' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByRole('checkbox', { name: 'parser' })).toHaveFocus()
    })

    it('moves focus to Submit on the confirm step', async () => {
      render(<Harness batch={survey} />)
      await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
      await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
      expect(screen.getByRole('button', { name: 'Submit' })).toHaveFocus()
    })

    it('groups the choices under the question text', () => {
      render(<Harness batch={survey} />)
      expect(screen.getByRole('group', { name: 'Which packages?' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Which packages?' })).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: 'lexer' })).toBeInTheDocument()
    })

    it('labels the typed answer and announces the pager as text alone', async () => {
      const { container } = render(<Harness batch={survey} />)
      expect(screen.getByText('1 / 2')).toBeInTheDocument()
      expect(screen.getByText('Question 1 of 2')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Skip' }))
      expect(screen.getByRole('textbox', { name: 'Your answer' })).toBeInTheDocument()
      expect(screen.getByText('2 / 2')).toBeInTheDocument()
      expect(screen.getByText('Question 2 of 2')).toBeInTheDocument()
      expect(container.querySelector('[aria-live]')).toBeNull()
    })

    it('leaves the first focus to the dock and sends once under StrictMode', async () => {
      const onSubmit = vi.fn(async () => undefined)
      render(
        <StrictMode>
          <Harness batch={flavor} onSubmit={onSubmit} />
        </StrictMode>,
      )
      expect(screen.getByRole('radio', { name: /Cyan/ })).not.toHaveFocus()
      tick(600)
      await userEvent.click(screen.getByRole('radio', { name: /Cyan/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(onSubmit).toHaveBeenCalledTimes(1)
      expect(onSubmit).toHaveBeenCalledWith([{ question_id: 'flavor', selected_ids: ['cyan'] }])
    })

    it('keeps the answers when the person goes back', async () => {
      render(<Harness batch={survey} />)
      await userEvent.click(screen.getByRole('checkbox', { name: 'lexer' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next' }))
      await userEvent.click(screen.getByRole('button', { name: 'Back' }))
      expect(screen.getByRole('checkbox', { name: 'lexer' })).toBeChecked()
    })
  })
})
