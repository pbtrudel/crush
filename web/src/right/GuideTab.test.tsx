import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import GuideTab from './GuideTab'

describe('GuideTab', () => {
  it('offers one capsule per kind that has a body', async () => {
    const onPick = vi.fn()
    render(<GuideTab available={['files', 'review']} onPick={onPick} />)
    const list = screen.getByRole('list', { name: 'Open a tab' })
    expect(list.querySelectorAll('button')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: /^Review/ }))
    expect(onPick).toHaveBeenCalledWith('review')
  })

  it('says so when there is nothing to open', () => {
    render(<GuideTab available={[]} onPick={vi.fn()} />)
    expect(screen.getByText('Nothing to open here yet.')).toBeInTheDocument()
  })
})
