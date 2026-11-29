import type { TabKind } from './tabs'
import styles from './GuideTab.module.css'

export interface GuideTabProps {
  // available are the kinds that have a body; the guide offers those.
  available: readonly TabKind[]
  onPick(kind: TabKind): void
}

// entries are the doors the guide shows, in order. A preview opens from a
// file, never from the guide.
const entries: { kind: TabKind; title: string; description: string }[] = [
  { kind: 'files', title: 'Files', description: 'Browse and search the working directory.' },
  { kind: 'review', title: 'Review', description: 'Read the diffs of the files this session changed.' },
]

// GuideTab is the panel's home: DSH's start page of doors. Picking one
// opens that kind in the guide's place.
export default function GuideTab({ available, onPick }: GuideTabProps) {
  const shown = entries.filter((entry) => available.includes(entry.kind))
  return (
    <div className={styles.guide}>
      {shown.length === 0 ? (
        <p className={styles.empty}>Nothing to open here yet.</p>
      ) : (
        <ul className={styles.entries} aria-label="Open a tab">
          {shown.map((entry) => (
            <li key={entry.kind}>
              <button type="button" className={styles.entry} onClick={() => onPick(entry.kind)}>
                <span className={styles.entryTitle}>{entry.title}</span>
                <span className={styles.entryDescription}>{entry.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
