import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { memoryStorage } from '../app/storage'
import { draftsKey } from '../composer/drafts'
import { fontsKey } from '../theme/fonts'
import { expansionKey } from '../tools/expansion'
import { generalSection } from './GeneralSection'
import { settingsServices } from './testing'

const General = generalSection.Body

afterEach(() => vi.useRealTimers())

describe('General settings', () => {
  it('switches the theme', async () => {
    const services = settingsServices()
    render(<General services={services} />)
    const group = screen.getByRole('radiogroup', { name: 'Theme' })
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(services.theme.get()).toBe('dark')
    expect(services.storage.getItem('crush.theme')).toBe('dark')
    expect(group).toBeInTheDocument()
  })

  it('changes and resets the font sizes', async () => {
    const services = settingsServices()
    render(<General services={services} />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Text size' }), '16')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Terminal size' }), '15')
    expect(services.fonts.get()).toEqual({ text: 16, code: 11, terminal: 15 })
    expect(services.storage.getItem(fontsKey)).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reset sizes' }))
    expect(services.fonts.get()).toEqual({ text: 14, code: 11, terminal: 13 })
    expect(screen.getByRole('combobox', { name: 'Code size' })).toHaveValue('11')
  })

  it('clears the saved drafts on the second press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const services = settingsServices({ storage: memoryStorage({ [draftsKey]: '{"s1":{"text":"hi"}}' }) })
    render(<General services={services} />)
    await user.click(screen.getByRole('button', { name: 'Clear saved drafts' }))
    expect(services.storage.getItem(draftsKey), 'the first press only arms').not.toBeNull()
    expect(screen.getByRole('button', { name: 'Confirm clearing every saved draft' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Confirm clearing every saved draft' }))
    expect(services.storage.getItem(draftsKey)).toBeNull()
    expect(services.toasts.get().map((toast) => toast.text)).toEqual(['Saved drafts cleared.'])
  })

  it('chooses which cards start open', async () => {
    const services = settingsServices()
    render(<General services={services} />)
    const edit = screen.getByRole('combobox', { name: 'edit card' })
    expect(edit).toHaveValue('default')
    await userEvent.selectOptions(edit, 'expanded')
    expect(edit).toHaveValue('expanded')
    expect(services.storage.getItem(expansionKey)).toBe('{"edit":"expanded"}')
    await userEvent.selectOptions(edit, 'collapsed')
    expect(services.storage.getItem(expansionKey)).toBe('{"edit":"collapsed"}')
    await userEvent.selectOptions(edit, 'default')
    expect(edit).toHaveValue('default')
    expect(services.storage.getItem(expansionKey)).toBe('{}')
  })
})
