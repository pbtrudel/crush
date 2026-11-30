import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SettingRow, useRowDescription } from './Section'

// GoButton is a control that points its description at its row's, the way
// the Agent Teams switch does: it reads the id from inside the row.
function GoButton() {
  const descriptionId = useRowDescription()
  return (
    <button type="button" aria-describedby={descriptionId}>
      Go
    </button>
  )
}

function Probe({ described }: { described: boolean }) {
  return (
    <SettingRow title="Row" description={described ? 'What it does' : undefined}>
      <GoButton />
    </SettingRow>
  )
}

describe('SettingRow', () => {
  // Ruling: a row without a description has no id to point at, so its
  // controls carry no aria-describedby at all.
  it('describes a control by its row only when the row has a description', () => {
    const { rerender } = render(<Probe described />)
    expect(screen.getByRole('button', { name: 'Go' })).toHaveAccessibleDescription('What it does')
    rerender(<Probe described={false} />)
    expect(screen.getByRole('button', { name: 'Go' })).not.toHaveAttribute('aria-describedby')
  })
})
