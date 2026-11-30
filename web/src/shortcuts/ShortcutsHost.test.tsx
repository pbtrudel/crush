import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSyncExternalStore } from 'react'
import { describe, expect, it } from 'vitest'

import Modal from '../interactions/Modal'
import { createShortcutsLauncher, type ShortcutsLauncher } from './launcher'
import ShortcutsHost, { useShortcutKeys } from './ShortcutsHost'

function Harness({
  launcher,
  other = false,
  settings = false,
}: {
  launcher: ShortcutsLauncher
  other?: boolean
  settings?: boolean
}) {
  useShortcutKeys(launcher, false)
  const openId = useSyncExternalStore(launcher.subscribe, launcher.get)
  return (
    <>
      <button type="button">Before</button>
      {other ? (
        <Modal labelledBy="other">
          <h2 id="other">Other dialog</h2>
        </Modal>
      ) : null}
      {settings ? (
        <Modal labelledBy="settings">
          <div data-settings-dialog="">
            <h2 id="settings">Settings</h2>
          </div>
        </Modal>
      ) : null}
      {openId === null ? null : <ShortcutsHost key={openId} launcher={launcher} />}
    </>
  )
}

const chord = (init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', {
    key: '/',
    code: 'Slash',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  })

// press sends the chord from wherever the focus is, the way a key press
// travels from the focused control up to the window.
function press(init: KeyboardEventInit = {}) {
  act(() => {
    ;(document.activeElement ?? window).dispatchEvent(chord(init))
  })
}

describe('the Mod+/ key', () => {
  it('opens the reference and closes it again, handing the focus back', async () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} />)
    const before = screen.getByRole('button', { name: 'Before' })
    before.focus()
    press()
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    // The chunk loads on the first open, and the search takes the focus in a
    // passive effect after it: both need waiting for.
    await screen.findByRole('searchbox', { name: 'Search shortcuts' }, { timeout: 3000 })
    await waitFor(() =>
      expect(screen.getByRole('searchbox', { name: 'Search shortcuts' })).toHaveFocus(),
    )
    press()
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull()
    await act(async () => undefined)
    expect(before).toHaveFocus()
  })

  it('ignores a held key and a composition', () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} />)
    press({ repeat: true })
    expect(launcher.get(), 'a held key is not a press').toBeNull()
    press({ isComposing: true })
    expect(launcher.get(), 'an IME composition is not a press').toBeNull()
  })

  it('leaves the chord to the dialog on top', () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} other />)
    press()
    expect(launcher.get(), 'another dialog owns the keyboard').toBeNull()
  })

  // Ruling R28: Settings is the one dialog the chord reaches through, so
  // the reference opens over it and the same chord closes it again.
  it('opens over Settings and toggles there', async () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} settings />)
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    press()
    expect(launcher.get(), 'Settings lets the chord through').not.toBeNull()
    expect(await screen.findByRole('searchbox', { name: 'Search shortcuts' })).toBeInTheDocument()
    press()
    expect(launcher.get(), 'the same chord closes it').toBeNull()
  })

  // The composer binds keys of its own, but it has no use for this chord:
  // the reference opens from inside the editor too.
  it('opens from inside the composer', async () => {
    const launcher = createShortcutsLauncher()
    render(
      <>
        <div data-composer="">
          <div contentEditable suppressContentEditableWarning role="textbox" aria-label="Message">
            a draft
          </div>
        </div>
        <Harness launcher={launcher} />
      </>,
    )
    screen.getByRole('textbox', { name: 'Message' }).focus()
    press()
    expect(launcher.get()).not.toBeNull()
    expect(await screen.findByRole('searchbox', { name: 'Search shortcuts' })).toBeInTheDocument()
  })

  it('closes on Escape', async () => {
    const launcher = createShortcutsLauncher()
    render(<Harness launcher={launcher} />)
    act(() => launcher.open())
    await screen.findByRole('searchbox', { name: 'Search shortcuts' })
    await userEvent.keyboard('{Escape}')
    expect(launcher.get()).toBeNull()
  })
})
