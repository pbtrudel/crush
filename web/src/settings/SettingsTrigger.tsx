import { useSyncExternalStore } from 'react'

import { useSettings } from './launcher'
import styles from './Settings.module.css'

// SettingsTrigger is the sidebar foot's row that opens Settings. In the
// rail it is a 36px icon with the same name.
export default function SettingsTrigger() {
  const launcher = useSettings()
  const open = useSyncExternalStore(launcher.subscribe, () => launcher.get() !== null)
  return (
    <button
      type="button"
      className={styles.trigger}
      aria-label="Settings"
      aria-haspopup="dialog"
      aria-expanded={open}
      data-settings-trigger=""
      onClick={() => launcher.open()}
    >
      <span aria-hidden="true">⚙</span>
      <span className={styles.triggerLabel} aria-hidden="true">
        Settings
      </span>
    </button>
  )
}
