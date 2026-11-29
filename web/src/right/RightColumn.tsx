import { Component, Suspense, lazy, useRef, type ReactNode } from 'react'

import { dockCard, land, useFocusLeave } from '../interactions/focus'
import { rightToggle } from './control'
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

// RightColumn is the first-paint half of the side panel. When it goes
// while it holds the focus, the focus goes to the header toggle, or to the
// request card that arrived to dismiss it (Ruling R17); the hand-back waits
// a microtask because, below the breakpoint, the conversation those sit in
// stops being inert in the same commit.
export default function RightColumn(props: RightPanelProps) {
  const node = useRef<HTMLDivElement>(null)
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => land(dockCard() ?? rightToggle()))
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
