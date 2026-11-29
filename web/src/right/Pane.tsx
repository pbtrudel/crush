import { clsx } from 'clsx'
import { useEffect, type KeyboardEvent, type ReactNode } from 'react'

import { isComposingKey } from '../composer/editor/keymap'
import { isQuiet, type DockLayout } from './dock'
import { panelDomId, tabDomId, tabTitle } from './tabs'
import styles from './Dock.module.css'

export interface PaneProps {
  layout: DockLayout
  index: number
  onActivate(id: string): void
  // onClose closes a tab; keyboard says the focus must follow.
  onClose(id: string, keyboard: boolean): void
  onMove(id: string): void
  onSplit(): void
  onClosePane(): void
  onCollapse(): void
  onFocusPane(): void
  children: ReactNode
}

// Pane draws one pane: its tab strip and the active tab's panel. The tab
// list owns tabs only: a chip's close mark is a pointer-only span beside
// the tab's button, and the keyboard closes with Delete.
export default function Pane({
  layout,
  index,
  onActivate,
  onClose,
  onMove,
  onSplit,
  onClosePane,
  onCollapse,
  onFocusPane,
  children,
}: PaneProps) {
  const pane = layout.panes[index]
  const count = layout.panes.length
  const active = pane.active
  const label = count === 1 ? 'Tabs' : index === 0 ? 'Left pane tabs' : 'Right pane tabs'
  const canMove = !isQuiet(layout, active) && (count === 2 || pane.tabs.length > 1)

  // A strip whose tabs overflow starts at its left edge, which can leave
  // the active tab past it; the mount, and every activation a body makes
  // without focusing the tab, brings it back into view. jsdom has no
  // layout, so a missing scrollIntoView is fine.
  useEffect(() => {
    document.getElementById(tabDomId(active))?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A held key, an IME commit or a key a control already handled never
    // moves or closes a tab (Ruling R8).
    if (event.defaultPrevented || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-tab]')
    const id = target?.dataset.tab
    if (id === undefined) {
      return
    }
    const at = pane.tabs.indexOf(id)
    let next: string | undefined
    switch (event.key) {
      case 'ArrowRight':
        next = pane.tabs[(at + 1) % pane.tabs.length]
        break
      case 'ArrowLeft':
        next = pane.tabs[(at - 1 + pane.tabs.length) % pane.tabs.length]
        break
      case 'Home':
        next = pane.tabs[0]
        break
      case 'End':
        next = pane.tabs[pane.tabs.length - 1]
        break
      case 'Delete':
      case 'Backspace':
        if (!isQuiet(layout, id)) {
          event.preventDefault()
          onClose(id, true)
        }
        return
      default:
        return
    }
    event.preventDefault()
    if (next !== undefined) {
      onActivate(next)
      document.getElementById(tabDomId(next))?.focus()
    }
  }

  return (
    <div className={styles.pane} data-pane={index} onFocusCapture={onFocusPane} onPointerDownCapture={onFocusPane}>
      <div className={styles.tabStrip}>
        <div role="tablist" aria-label={label} className={styles.stripTabs} onKeyDown={onKeyDown}>
          {pane.tabs.map((id) => {
            const tab = layout.tabs[id]
            const selected = id === active
            const quiet = isQuiet(layout, id)
            const title = tabTitle(tab)
            return (
              <div
                key={id}
                role="presentation"
                className={clsx(styles.tab, selected && styles.tabActive, quiet && styles.tabQuiet)}
              >
                <button
                  type="button"
                  role="tab"
                  id={tabDomId(id)}
                  data-tab={id}
                  className={styles.tabButton}
                  aria-selected={selected}
                  aria-controls={selected ? panelDomId(id) : undefined}
                  aria-keyshortcuts={quiet ? undefined : 'Delete'}
                  tabIndex={selected ? 0 : -1}
                  title={tab.kind === 'preview' ? tab.target : title}
                  onClick={() => onActivate(id)}
                >
                  <span className={styles.tabTitle}>{title}</span>
                </button>
                {quiet ? null : (
                  <span aria-hidden="true" className={styles.tabClose} data-close={id} onClick={() => onClose(id, false)}>
                    ×
                  </span>
                )}
              </div>
            )
          })}
        </div>
        <div className={styles.stripFill} />
        <div className={styles.stripChrome}>
          {canMove ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Move the tab to the other pane"
              title="Move the tab to the other pane"
              onClick={() => onMove(active)}
            >
              <span aria-hidden="true">⇄</span>
            </button>
          ) : null}
          {count === 1 ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Split the side panel"
              title="Split the side panel"
              onClick={onSplit}
            >
              <span aria-hidden="true">◫</span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Close this pane"
              title="Close this pane"
              onClick={onClosePane}
            >
              <span aria-hidden="true">⊟</span>
            </button>
          )}
          {index === count - 1 ? (
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Collapse the side panel"
              title="Collapse the side panel"
              onClick={() => onCollapse()}
            >
              <span aria-hidden="true">»</span>
            </button>
          ) : null}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panelDomId(active)}
        aria-labelledby={tabDomId(active)}
        className={styles.paneBody}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  )
}
