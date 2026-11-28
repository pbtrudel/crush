import { clsx } from 'clsx'
import { useEffect, useState } from 'react'

import type { MenuState } from './menu'
import { optionId, type MenuItem } from './types'
import styles from './TriggerMenu.module.css'

// triggerMenuMarker is the budget check's marker for this lazy chunk.
export const triggerMenuMarker = 'crush-lazy:trigger-menu'

export interface TriggerMenuProps {
  id: string
  state: MenuState
  onHover(source: string, index: number): void
  onPick(item: MenuItem): void
}

// TriggerMenu is the open / or @ menu over the editor. The focus stays in
// the editor the whole time: the options are pointed at with
// aria-activedescendant, and a pointer press never takes the focus. The
// status below speaks only when the menu opens, so typing a query does not
// flood a screen reader with result counts.
export default function TriggerMenu({ id, state, onHover, onPick }: TriggerMenuProps) {
  const label = state.hit?.trigger === '@' ? 'Files' : 'Commands'
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    setAnnouncement(`${label} menu open`)
  }, [label])
  if (!state.open) {
    return null
  }
  return (
    <div className={styles.menu} data-lazy={triggerMenuMarker}>
      <span role="status" aria-live="polite" className={styles.announce}>
        {announcement}
      </span>
      <div role="listbox" id={id} aria-label={label} className={styles.viewport}>
        {state.groups.map((group) => (
          <div role="group" key={group.source} aria-label={group.title}>
            <div className={styles.sectionTitle} aria-hidden="true">
              {group.title}
            </div>
            {group.items.map((item, index) => {
              const active = state.highlight?.source === group.source && state.highlight.index === index
              return (
                <div
                  key={item.id}
                  id={optionId(id, group.source, index)}
                  role="option"
                  aria-selected={active}
                  aria-disabled={group.status === 'pending' ? true : undefined}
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
