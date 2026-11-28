import { clsx } from 'clsx'
import { useEffect } from 'react'

import { validHighlight, type MenuState } from './menu'
import { optionId, type MenuItem } from './types'
import styles from './TriggerMenu.module.css'

// triggerMenuMarker is the budget check's marker for this lazy chunk.
export const triggerMenuMarker = 'crush-lazy:trigger-menu'

export interface TriggerMenuProps {
  id: string
  state: MenuState
  onHover(source: string, index: number): void
  onPick(item: MenuItem): void
  // onMount tells the composer the lazy component is in the DOM, so the
  // textbox only sets aria-controls once the id it names exists.
  onMount?(): void
}

// TriggerMenu is the open / or @ menu over the editor. The focus stays in
// the editor the whole time: the options are pointed at with
// aria-activedescendant, and a pointer press never takes the focus. The
// active row is always a ready, rendered one; a pending query leaves the
// stale rows selectable-looking but never active.
export default function TriggerMenu({ id, state, onHover, onPick, onMount }: TriggerMenuProps) {
  const label = state.hit?.trigger === '@' ? 'Files' : 'Commands'
  useEffect(() => {
    onMount?.()
  }, [onMount])
  if (!state.open) {
    return null
  }
  const highlight = validHighlight(state.highlight, state.groups)
  const hasItems = state.groups.some((group) => group.items.length > 0)
  return (
    <div className={styles.menu} data-lazy={triggerMenuMarker}>
      {hasItems ? null : <div className={styles.statusRow}>Loading…</div>}
      <div role="listbox" id={id} aria-label={label} className={styles.viewport}>
        {state.groups.map((group) => (
          <div role="group" key={group.source} aria-label={group.title}>
            <div className={styles.sectionTitle} aria-hidden="true">
              {group.title}
            </div>
            {group.items.map((item, index) => {
              const active = highlight?.source === group.source && highlight.index === index
              return (
                <div
                  key={item.id}
                  id={optionId(id, group.source, index)}
                  role="option"
                  aria-selected={active}
                  aria-disabled={group.status === 'pending' ? true : undefined}
                  aria-label={item.detail === '' ? item.label : `${item.label}, ${item.detail}`}
                  className={clsx(styles.item, active && styles.active)}
                  onPointerMove={() => onHover(group.source, index)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => (group.status === 'ready' ? onPick(item) : undefined)}
                >
                  <span className={styles.itemName}>{item.label}</span>
                  {item.detail !== '' ? <span className={styles.itemDetail}>{item.detail}</span> : null}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
