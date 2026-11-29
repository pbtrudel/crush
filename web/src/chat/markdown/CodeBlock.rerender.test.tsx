import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import CodeBlock from './CodeBlock'

// The hook's call count is the block's render count: a memoised block
// whose props did not change is not asked again.
const { renders } = vi.hoisted(() => ({ renders: { count: 0 } }))

vi.mock('./useHighlight', () => ({
  useHighlight: () => {
    renders.count += 1
    return null
  },
}))

function Page({ tick }: { tick: number }) {
  return (
    <div data-tick={tick}>
      <CodeBlock code={'const a = 1'} language="ts" />
    </div>
  )
}

describe('CodeBlock re-renders', () => {
  it('keeps its render when its props did not change', () => {
    const { rerender } = render(<Page tick={0} />)
    expect(renders.count).toBe(1)
    rerender(<Page tick={1} />)
    expect(renders.count).toBe(1)
  })
})
