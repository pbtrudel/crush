import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import PermissionPicker, { permissionLabel } from './PermissionPicker'
import pickerStyles from './Picker.module.css'
import PlanHandoff from './PlanHandoff'
import PlanModeChip from './PlanModeChip'

// deferred holds a request open so a test can see the pending controls.
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('PermissionPicker', () => {
  it('names the mode and offers Ask and Auto-approve', async () => {
    const onChange = vi.fn()
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    expect(screen.getByRole('radio', { name: /Ask/ })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    expect(onChange).toHaveBeenCalledWith('yolo')
  })

  it('shows sysadmin as the current mode, and never offers to enter it', async () => {
    render(<PermissionPicker mode="sysadmin" onChange={vi.fn()} />)
    expect(permissionLabel('sysadmin')).toBe('Sysadmin')
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Sysadmin' }))
    expect(screen.getByRole('radio', { name: /Sysadmin/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Sysadmin/ })).toBeDisabled()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
  })

  // The checked sysadmin radio is disabled, so it cannot take the focus the
  // panel would normally give it; the first mode the browser can enter does.
  it('focuses the first offered radio when the checked one is disabled', async () => {
    render(<PermissionPicker mode="sysadmin" onChange={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Sysadmin' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: /Ask/ })).toHaveFocus())
  })

  it('can leave sysadmin for one of the offered modes', async () => {
    const onChange = vi.fn()
    render(<PermissionPicker mode="sysadmin" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Sysadmin' }))
    await userEvent.click(screen.getByRole('radio', { name: /Ask/ }))
    expect(onChange).toHaveBeenCalledWith('normal')
  })

  it('names every mode it can report', () => {
    expect(permissionLabel('normal')).toBe('Ask')
    expect(permissionLabel('yolo')).toBe('Auto-approve')
    expect(permissionLabel('sysadmin')).toBe('Sysadmin')
    // A mode a later gateway adds is not claimed to be one it is not.
    expect(permissionLabel('some-new-mode')).toBe('Ask')
  })

  // A native radio group moves and checks with the arrows; it chooses only
  // on a click, Enter or Space. Chromium fires the change between the arrow
  // keydown and its keyup, so the preview lasts until the keyup.
  it('walks the group with the arrows without changing the mode, and chooses on Enter', async () => {
    const onChange = vi.fn()
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: /Ask/ })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('radio', { name: /Auto-approve/ })).toBeChecked()
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('yolo')
  })

  it('chooses the radio the arrows moved to, with Space', async () => {
    const onChange = vi.fn()
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: /Ask/ })).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.keyboard(' ')
    expect(onChange).toHaveBeenCalledWith('yolo')
  })

  // The radios follow the reported mode, so a click draws its choice
  // checked while the request is in flight; a refusal clears it again.
  it('draws the chosen mode checked while the change is in flight', async () => {
    const gate = deferred<void>()
    const onChange = vi.fn(() => gate.promise)
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    expect(screen.getByRole('radio', { name: /Auto-approve/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Ask/ })).not.toBeChecked()
    await act(async () => {
      gate.resolve(undefined)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('puts the mode radio back when the change is refused', async () => {
    let reject: (cause: unknown) => void = () => undefined
    const promise = new Promise<void>((_resolve, rej) => {
      reject = rej
    })
    const onChange = vi.fn(() => promise)
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    expect(screen.getByRole('radio', { name: /Auto-approve/ })).toBeChecked()
    await act(async () => {
      reject(new Error('the mode was refused'))
    })
    // The picker closes its panel on both answers, so the checked radio is
    // read from the next open, which follows the mode the tab still holds.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    expect(screen.getByRole('radio', { name: /Ask/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Auto-approve/ })).not.toBeChecked()
  })

  // A pending change is held with aria-disabled, never disabled: the focus
  // must stay where the person put it while the answer lands.
  it('holds its options with aria-disabled, not disabled, while a change is in flight', async () => {
    const gate = deferred<void>()
    const onChange = vi.fn(() => gate.promise)
    render(<PermissionPicker mode="normal" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    const auto = screen.getByRole('radio', { name: /Auto-approve/ })
    expect(auto).toHaveAttribute('aria-disabled', 'true')
    expect(auto).toBeEnabled()
    fireEvent.click(auto)
    expect(onChange).toHaveBeenCalledTimes(1)
    await act(async () => {
      gate.resolve(undefined)
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on Escape and gives the focus back to its button', async () => {
    render(<PermissionPicker mode="normal" onChange={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Permissions: Ask' })
    await userEvent.click(button)
    await screen.findByRole('dialog', { name: 'Permissions' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()
  })

  // A focus that leaves for a real target ends the popover, the way the
  // model picker's does; a focus that stays inside it (the arrows moving
  // between radios) keeps it open.
  it('closes when the focus leaves it', async () => {
    render(
      <>
        <PermissionPicker mode="normal" onChange={vi.fn()} />
        <button type="button">elsewhere</button>
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: /Ask/ })).toHaveFocus())
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'elsewhere' })).toHaveFocus()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens a labelled dialog from a button that names the panel it controls', async () => {
    render(<PermissionPicker mode="normal" onChange={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Permissions: Ask' })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).not.toHaveAttribute('aria-controls')
    await userEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Permissions' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', dialog.id)
  })

  it('opens and chooses under StrictMode', async () => {
    const onChange = vi.fn()
    render(
      <StrictMode>
        <PermissionPicker mode="normal" onChange={onChange} />
      </StrictMode>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Permissions: Ask' }))
    await userEvent.click(screen.getByRole('radio', { name: /Auto-approve/ }))
    expect(onChange).toHaveBeenCalledWith('yolo')
  })

  it('adds no live region of its own', () => {
    const view = render(<PermissionPicker mode="normal" onChange={vi.fn()} />)
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })
})

describe('PlanModeChip', () => {
  it('reads as pressed in plan mode and asks for the other mode', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<PlanModeChip mode="code" onToggle={onToggle} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    expect(onToggle).toHaveBeenCalledWith('plan')
    rerender(<PlanModeChip mode="plan" onToggle={onToggle} />)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  // The terminal owns the mode: a press asks, it never flips the chip. One
  // toggle is in flight at a time, held with aria-disabled.
  it('never flips itself and sends one request while the toggle is in flight', async () => {
    const gate = deferred<void>()
    const onToggle = vi.fn(() => gate.promise)
    render(<PlanModeChip mode="code" onToggle={onToggle} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    await userEvent.dblClick(chip)
    expect(onToggle.mock.calls).toEqual([['plan']])
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(chip).toHaveAttribute('aria-disabled', 'true')
    await act(async () => {
      gate.resolve(undefined)
    })
    await waitFor(() => expect(chip).not.toHaveAttribute('aria-disabled'))
    expect(chip).toHaveAttribute('aria-pressed', 'false')
  })

  // The pressed ink is a custom property declared on the picker scope, so
  // the chip has to sit in it; on its own the button would inherit the
  // card's ink and never show the pressed mix the contrast test pins.
  it('sits in the picker scope that declares its pressed ink', () => {
    render(<PlanModeChip mode="plan" onToggle={vi.fn()} />)
    const chip = screen.getByRole('button', { name: 'Plan mode' })
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(chip.parentElement).toHaveClass(pickerStyles.picker)
  })

  it('adds no live region of its own', () => {
    const view = render(<PlanModeChip mode="code" onToggle={vi.fn()} />)
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })
})

describe('PlanHandoff', () => {
  it('offers the two handoffs and keep planning', async () => {
    const onHandoff = vi.fn()
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={onHandoff} onKeepPlanning={onKeepPlanning} />)
    expect(screen.getByRole('region', { name: 'Plan ready' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start coding with auto-approve' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(onHandoff.mock.calls).toEqual([['code'], ['code_yolo']])
    expect(onKeepPlanning).toHaveBeenCalled()
  })

  it('hands off once while the first handoff is in flight', async () => {
    const gate = deferred<void>()
    const onHandoff = vi.fn(() => gate.promise)
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={onHandoff} onKeepPlanning={onKeepPlanning} />)
    const start = screen.getByRole('button', { name: 'Start coding' })
    await userEvent.dblClick(start)
    expect(onHandoff.mock.calls).toEqual([['code']])
    for (const name of ['Start coding', 'Start coding with auto-approve', 'Keep planning']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
    }
    // A keep-planning press while the handoff is in flight is held too: the
    // card must not vanish under a request whose failure would leave it
    // hidden and the plan pending.
    await userEvent.click(screen.getByRole('button', { name: 'Keep planning' }))
    expect(onKeepPlanning).not.toHaveBeenCalled()
    await act(async () => {
      gate.resolve(undefined)
    })
    await waitFor(() => expect(start).not.toHaveAttribute('aria-disabled'))
  })

  // The TUI's Escape collapses the handoff and keeps the plan pending, so
  // the card does the same: hide it, never confirm it.
  it('keeps planning on Escape inside the card', () => {
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={vi.fn()} onKeepPlanning={onKeepPlanning} />)
    const card = screen.getByRole('region', { name: 'Plan ready' })
    expect(fireEvent.keyDown(card, { key: 'Escape' })).toBe(false)
    expect(onKeepPlanning).toHaveBeenCalledTimes(1)
  })

  // The card's own Escape takes the same in-flight guard as its buttons: a
  // failure must not leave the card hidden with the plan still pending.
  it('keeps planning on Escape only when no handoff is in flight', async () => {
    const gate = deferred<void>()
    const onHandoff = vi.fn(() => gate.promise)
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={onHandoff} onKeepPlanning={onKeepPlanning} />)
    const card = screen.getByRole('region', { name: 'Plan ready' })
    await userEvent.click(screen.getByRole('button', { name: 'Start coding' }))
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(onKeepPlanning).not.toHaveBeenCalled()
    await act(async () => {
      gate.resolve(undefined)
    })
    fireEvent.keyDown(card, { key: 'Escape' })
    expect(onKeepPlanning).toHaveBeenCalledTimes(1)
  })

  // Start coding turns any mode but Ask off; the card says what, under the
  // button, without changing its name.
  it('says what Start coding turns off when the mode is not Ask', () => {
    const view = render(
      <PlanHandoff permissionMode="normal" onHandoff={vi.fn()} onKeepPlanning={vi.fn()} />,
    )
    const start = () => screen.getByRole('button', { name: 'Start coding' })
    expect(start()).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByText('Turns auto-approve off.')).toBeNull()
    view.rerender(
      <PlanHandoff permissionMode="yolo" onHandoff={vi.fn()} onKeepPlanning={vi.fn()} />,
    )
    expect(start()).toHaveAccessibleDescription('Turns auto-approve off.')
    expect(screen.getByText('Turns auto-approve off.')).toBeInTheDocument()
    view.rerender(
      <PlanHandoff permissionMode="sysadmin" onHandoff={vi.fn()} onKeepPlanning={vi.fn()} />,
    )
    expect(start()).toHaveAccessibleDescription('Leaves sysadmin.')
    expect(screen.getByText('Leaves sysadmin.')).toBeInTheDocument()
    expect(screen.queryByText('Turns auto-approve off.')).toBeNull()
  })

  it('leaves an Escape that ends a composition to the composition', () => {
    const onKeepPlanning = vi.fn()
    render(<PlanHandoff onHandoff={vi.fn()} onKeepPlanning={onKeepPlanning} />)
    const card = screen.getByRole('region', { name: 'Plan ready' })
    fireEvent.keyDown(card, { key: 'Escape', isComposing: true })
    expect(onKeepPlanning).not.toHaveBeenCalled()
  })

  it('adds no live region of its own', () => {
    const view = render(<PlanHandoff onHandoff={vi.fn()} onKeepPlanning={vi.fn()} />)
    expect(view.container.querySelector('[aria-live]')).toBeNull()
  })
})
