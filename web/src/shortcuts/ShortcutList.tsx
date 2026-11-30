import { useId } from 'react'

import { groupTitles, keyLabel, type ShortcutEntry, type ShortcutGroup } from './catalog'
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
}: {
  entries: readonly ShortcutEntry[]
  mac: boolean
}) {
  return (
    <>
      {order.map((group) => {
        const rows = entries.filter((entry) => entry.group === group)
        return rows.length === 0 ? null : (
          <Group key={group} title={groupTitles[group]} rows={rows} mac={mac} />
        )
      })}
    </>
  )
}

function Group({ title, rows, mac }: { title: string; rows: ShortcutEntry[]; mac: boolean }) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.group}>
        {title}
      </h3>
      <ul className={styles.rows}>
        {rows.map((entry) => (
          <li key={entry.id} className={styles.row}>
            <span className={styles.label}>{entry.label}</span>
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
