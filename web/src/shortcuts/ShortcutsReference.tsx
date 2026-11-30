import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { matchShortcuts } from './catalog'
import { isMacPlatform } from './keys'
import styles from './Reference.module.css'
import ShortcutList from './ShortcutList'

// shortcutsMarker is the budget check's marker for this lazy chunk.
export const shortcutsMarker = 'crush-lazy:shortcuts'

// ShortcutsReference is the inside of the reference's Modal: the search and
// the filtered list. The count of matches is plain text, never a live
// region: the tab keeps the four it has.
export default function ShortcutsReference() {
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [mac] = useState(isMacPlatform)
  const matches = matchShortcuts(query, mac)
  // The Modal focused its own root while this chunk loaded; the search takes
  // the focus once it exists, once (StrictMode's second run finds it moved).
  useEffect(() => {
    const dialog = search.current?.closest<HTMLElement>('[role="dialog"]')
    if (dialog !== null && dialog !== undefined && document.activeElement === dialog) {
      search.current?.focus()
    }
  }, [])
  return (
    <>
      <div className={styles.searchRow} data-marker={shortcutsMarker}>
        <input
          ref={search}
          type="search"
          className={styles.search}
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          data-autofocus=""
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            // Enter in the search is a search of its own: nothing else may
            // take it, and the dialog stays.
            if (event.key === 'Enter') {
              event.preventDefault()
            }
          }}
        />
      </div>
      <div className={styles.list} tabIndex={0} role="group" aria-label="Shortcuts">
        <ShortcutList entries={matches} mac={mac} />
        {matches.length === 0 ? <p className={styles.empty}>No shortcut matches.</p> : null}
      </div>
    </>
  )
}
