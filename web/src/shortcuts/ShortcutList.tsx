import { useId } from 'react'

import { entryLabel, groupTitles, keyLabel, type ShortcutEntry, type ShortcutGroup } from './catalog'
import styles from './Reference.module.css'

// order is the reference's reading order; a group with no row left draws
// nothing.
const order: ShortcutGroup[] = ['app', 'composer', 'menus', 'cards', 'panels']

// ShortcutList draws catalog rows under their group headings. Both the
// reference's lazy chunk and the Settings section show it, and neither
// loads it into first paint.
export default function ShortcutList({
  entries,
  mac,
  level = 3,
}: {
  entries: readonly ShortcutEntry[]
  mac: boolean
  // level is the group headings' place in the page: h3 in the reference,
  // h4 under a Settings section's own title.
  level?: 3 | 4
}) {
  return (
    <>
      {order.map((group) => {
        const rows = entries.filter((entry) => entry.group === group)
        return rows.length === 0 ? null : (
          <Group key={group} title={groupTitles[group]} rows={rows} mac={mac} level={level} />
        )
      })}
    </>
  )
}

function Group({
  title,
  rows,
  mac,
  level,
}: {
  title: string
  rows: ShortcutEntry[]
  mac: boolean
  level: 3 | 4
}) {
  const titleId = useId()
  const Heading = level === 4 ? 'h4' : 'h3'
  return (
    <section aria-labelledby={titleId}>
      <Heading id={titleId} className={styles.group}>
        {title}
      </Heading>
      <ul className={styles.rows}>
        {rows.map((entry) => (
          <li key={entry.id} className={styles.row}>
            <span className={styles.label}>{entryLabel(entry, mac)}</span>
            <span className={styles.chords}>
              {entry.keys.map((chord) => (
                <span key={chord.join('+')} className={styles.chord}>
                  {chord.map((part) => (
                    <kbd key={part} className={styles.key}>
                      {keyLabel(part, mac)}
                    </kbd>
                  ))}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
