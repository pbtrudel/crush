import { Component, Suspense, lazy, useRef, type MutableRefObject, type ReactNode } from 'react'

import { dockCard, land, useFocusLeave } from '../interactions/focus'
import { rightToggle, type RightDismissReason } from './control'
import type { RightPanelProps } from './RightPanel'
import styles from './RightColumn.module.css'

// The dock and every tab body are one chunk of their own: a tab that
// never opens the side panel never loads them.
const RightPanel = lazy(() => import('./RightPanel'))

interface BoundaryState {
  failed: boolean
}

// PanelBoundary keeps a chunk that failed to load inside the column: the
// rest of the page goes on.
class PanelBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>The side panel could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

export interface RightColumnProps extends RightPanelProps {
  // dismissal is what closed the panel: the shell records the reason the
  // frame gave, and the hand-back below reads it once, so only a card
  // arrival sends the focus into the card (Ruling R17).
  dismissal: MutableRefObject<RightDismissReason>
}

// RightColumn is the first-paint half of the side panel. When it goes
// while it holds the focus, the focus goes to the header toggle — or, when
// a request card arrived to dismiss the panel, to that card (Ruling R17).
// The hand-back waits a microtask because, below the breakpoint, the
// conversation those sit in stops being inert in the same commit.
export default function RightColumn({ dismissal, ...props }: RightColumnProps) {
  const node = useRef<HTMLDivElement>(null)
  useFocusLeave(node, (held) => {
    // Read once: the next close records its own reason.
    const byCard = dismissal.current === 'card'
    dismissal.current = null
    if (held) {
      queueMicrotask(() => land(byCard ? (dockCard() ?? rightToggle()) : rightToggle()))
    }
  })
  return (
    <div ref={node} className={styles.column}>
      <PanelBoundary>
        <Suspense fallback={<p className={styles.note}>Loading the side panel…</p>}>
          <RightPanel {...props} />
        </Suspense>
      </PanelBoundary>
    </div>
  )
}
