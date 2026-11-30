import { useState } from 'react'

import { shortcutCatalog } from '../shortcuts/catalog'
import { isMacPlatform } from '../shortcuts/keys'
import ShortcutList from '../shortcuts/ShortcutList'
import { SettingRow } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

function ShortcutsBody({ services }: SettingsSectionProps) {
  const [mac] = useState(isMacPlatform)
  return (
    <>
      <SettingRow
        title="Search"
        description={`${mac ? '⌘' : 'Ctrl'}+/ opens the reference anywhere in the tab.`}
      >
        <button
          type="button"
          className={styles.button}
          aria-label="Search the shortcuts"
          onClick={() => services.shortcuts.open()}
        >
          Search
        </button>
      </SettingRow>
      <ShortcutList entries={shortcutCatalog} mac={mac} level={4} />
    </>
  )
}

export const shortcutsSection: SettingsSectionDef = {
  id: 'shortcuts',
  label: 'Keyboard shortcuts',
  Body: ShortcutsBody,
}
