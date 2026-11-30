import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import Modal from './Modal'

function Harness({ onEscape }: { onEscape?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? (
        <Modal labelledBy="t" onEscape={onEscape ?? (() => setOpen(false))}>
          <h2 id="t">Unlock</h2>
          <input aria-label="Passphrase" data-autofocus="" />
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </Modal>
      ) : null}
    </>
  )
}

// A text entry opener stands for the composer: a key typed on the way in
// must not land in the field the dialog just put under the focus.
function TextOpenerHarness() {
  const [open, setOpen] = useState(false)
  const editor = useRef<HTMLInputElement>(null)
  return (
    <>
      <input aria-label="Editor" ref={editor} />
      <button
        type="button"
        onClick={() => {
          editor.current?.focus()
          setOpen(true)
        }}
      >
        Open
      </button>
      {open ? (
        <Modal labelledBy="t" onEscape={() => setOpen(false)}>
          <h2 id="t">Unlock</h2>
          <input aria-label="Passphrase" data-autofocus="" />
        </Modal>
      ) : null}
    </>
  )
}

// A modal whose opener goes away while it stands: the focus it gives back
// has nowhere to return to but the editor.
function VanishingOpenerHarness() {
  const [open, setOpen] = useState(false)
  const [opener, setOpener] = useState(true)
  return (
    <>
      <div data-composer="">
        <div role="textbox" contentEditable="true" aria-label="Message" />
      </div>
      {opener ? (
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
      ) : null}
      {open ? (
        <Modal labelledBy="t" onEscape={() => setOpen(false)}>
          <h2 id="t">Unlock</h2>
          <button type="button" onClick={() => setOpener(false)}>
            Vanish
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Close
          </button>
        </Modal>
      ) : null}
    </>
  )
}

// One prompt replaced by the next in a single commit: the closing dialog's
// hand-back must not pull the focus out of the one that took it.
function PromptSwapHarness() {
  const [open, setOpen] = useState(false)
  const [id, setId] = useState('a')
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? (
        <Modal key={id} labelledBy="t" onEscape={() => setOpen(false)}>
          <h2 id="t">Prompt {id}</h2>
          <button type="button" onClick={() => setId('b')}>
            Swap
          </button>
          <input aria-label={`Field ${id}`} data-autofocus="" />
        </Modal>
      ) : null}
    </>
  )
}

// A sign-in dialog that stands under a secure prompt. The toast button
// outside both of them holds the focus when the prompt arrives, so it is
// the prompt's opener; the sign-in is live again when the prompt closes.
function StackedDialogsHarness() {
  const [signIn, setSignIn] = useState(true)
  const [prompt, setPrompt] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setPrompt(true)}>
        Touch the key
      </button>
      {signIn ? (
        <div {...(prompt ? { inert: '' } : {})}>
          <Modal labelledBy="s" onEscape={() => setSignIn(false)}>
            <h2 id="s">Sign in</h2>
            <input aria-label="API key" data-autofocus="" />
          </Modal>
        </div>
      ) : null}
      {prompt ? (
        <Modal labelledBy="p" onEscape={() => setPrompt(false)}>
          <h2 id="p">Security key</h2>
          <button type="button" onClick={() => setPrompt(false)}>
            Close
          </button>
        </Modal>
      ) : null}
    </>
  )
}

// HeadingHarness stands a heading the tab order skips, the way a hand-back
// leaves the focus on a settings group's heading (Ruling R21): the dialog
// has to wrap around it.
function HeadingHarness({ at }: { at: 'middle' | 'end' }) {
  const heading = (
    <h3 tabIndex={-1} aria-label="Deep heading">
      Deep
    </h3>
  )
  return (
    <Modal labelledBy="t" onEscape={() => undefined}>
      <h2 id="t">Unlock</h2>
      <input aria-label="Passphrase" data-autofocus="" />
      {at === 'middle' ? heading : null}
      <button type="button">{'Close'}</button>
      {at === 'end' ? heading : null}
    </Modal>
  )
}

describe('Modal', () => {
  // A heading a hand-back focused is not in the tab order: Tab and Shift+Tab
  // follow where it sits, so the dialog still holds the keyboard.
  it('wraps from a heading after every item', () => {
    render(<HeadingHarness at="end" />)
    const heading = screen.getByRole('heading', { name: 'Deep heading' })
    heading.focus()
    fireEvent.keyDown(heading, { key: 'Tab' })
    expect(screen.getByLabelText('Passphrase')).toHaveFocus()
    heading.focus()
    fireEvent.keyDown(heading, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  })

  it('tabs from a heading between two items by where it sits', () => {
    render(<HeadingHarness at="middle" />)
    const heading = screen.getByRole('heading', { name: 'Deep heading' })
    heading.focus()
    fireEvent.keyDown(heading, { key: 'Tab' })
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
    heading.focus()
    fireEvent.keyDown(heading, { key: 'Tab', shiftKey: true })
    expect(screen.getByLabelText('Passphrase')).toHaveFocus()
  })

  it('takes the focus, keeps Tab inside and gives the focus back', async () => {
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Unlock' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    await userEvent.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(opener))
  })

  it('keeps the focus where it is when StrictMode remounts it', async () => {
    render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    )
    const opener = screen.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    // The first mount's cleanup queues its hand-back; a remount that found
    // the focus already inside must not give it away.
    expect(screen.getByRole('dialog', { name: 'Unlock' })).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByLabelText('Passphrase'))
    expect(document.activeElement).not.toBe(opener)
  })

  it('focuses itself, not the field, when the opener writes text', async () => {
    render(<TextOpenerHarness />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog', { name: 'Unlock' })
    expect(document.activeElement).toBe(dialog)
    expect(document.activeElement).not.toBe(screen.getByLabelText('Passphrase'))
  })

  it('keeps an Escape that ends a composition', () => {
    const onEscape = vi.fn()
    render(
      <Modal labelledBy="t" onEscape={onEscape}>
        <h2 id="t">Unlock</h2>
      </Modal>,
    )
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', isComposing: true })
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('keeps an Escape that the key itself repeats', () => {
    const onEscape = vi.fn()
    render(
      <Modal labelledBy="t" onEscape={onEscape}>
        <h2 id="t">Unlock</h2>
        <input aria-label="Passphrase" data-autofocus="" />
      </Modal>,
    )
    fireEvent.keyDown(screen.getByLabelText('Passphrase'), { key: 'Escape', repeat: true })
    expect(onEscape).not.toHaveBeenCalled()
  })

  // The frame's own window key handlers (the drawer's Tab trap, the
  // toast region's Escape) sit above the modal; a Tab inside the dialog
  // must not reach them (Ruling M7).
  it('stops Tab and Escape where they bubble', () => {
    const onEscape = vi.fn()
    render(
      <Modal labelledBy="t" onEscape={onEscape}>
        <h2 id="t">Unlock</h2>
        <input aria-label="Passphrase" data-autofocus="" />
      </Modal>,
    )
    const seen = vi.fn()
    window.addEventListener('keydown', seen)
    try {
      fireEvent.keyDown(screen.getByLabelText('Passphrase'), { key: 'x' })
      expect(seen).toHaveBeenCalledTimes(1)
      fireEvent.keyDown(screen.getByLabelText('Passphrase'), { key: 'Tab' })
      fireEvent.keyDown(screen.getByLabelText('Passphrase'), { key: 'Escape' })
      expect(seen).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', seen)
    }
  })

  it('gives the focus back to the editor when the opener is gone', async () => {
    render(<VanishingOpenerHarness />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await userEvent.click(screen.getByRole('button', { name: 'Vanish' }))
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    const editor = screen.getByRole('textbox', { name: 'Message' })
    await vi.waitFor(() => expect(document.activeElement).toBe(editor))
  })

  it('leaves the focus to the next prompt when one replaces another', async () => {
    render(<PromptSwapHarness />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(document.activeElement).toBe(screen.getByLabelText('Field a'))
    // A click that does not move the focus: the second prompt mounts under
    // the field the first held.
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }))
    const field = screen.getByLabelText('Field b')
    // The closing dialog's hand-back is queued a microtask out; the guard
    // is what decides who keeps the focus.
    await act(async () => undefined)
    expect(document.activeElement).toBe(field)
    expect(screen.getByRole('dialog', { name: 'Prompt b' })).toBeInTheDocument()
  })

  // The dialog under the prompt is live again when the prompt closes, and
  // it is the one the keyboard belongs to: the toast button behind it must
  // not take the focus back (Task 13 carry).
  it('hands the focus to the dialog still standing, not to a toast behind it', async () => {
    render(<StackedDialogsHarness />)
    expect(document.activeElement).toBe(screen.getByLabelText('API key'))
    // The toast region stays live outside the dialogs, so its button can be
    // clicked while the sign-in stands; the prompt it opens makes the
    // sign-in inert.
    await userEvent.click(screen.getByRole('button', { name: 'Touch the key' }))
    expect(screen.getByRole('dialog', { name: 'Security key' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Security key' })).toBeNull()
    const signIn = screen.getByRole('dialog', { name: 'Sign in' })
    await vi.waitFor(() => expect(document.activeElement).toBe(signIn))
  })

  it('reports a busy dialog', () => {
    render(
      <Modal labelledBy="t" busy>
        <h2 id="t">Unlock</h2>
      </Modal>,
    )
    expect(screen.getByRole('dialog', { name: 'Unlock' })).toHaveAttribute('aria-busy', 'true')
  })

  it('takes the wide size only when asked', () => {
    const { rerender } = render(
      <Modal labelledBy="t">
        <h2 id="t">Title</h2>
      </Modal>,
    )
    expect(screen.getByRole('dialog').className).not.toMatch(/wide/)
    rerender(
      <Modal labelledBy="t" wide>
        <h2 id="t">Title</h2>
      </Modal>,
    )
    expect(screen.getByRole('dialog').className).toMatch(/wide/)
  })
})
