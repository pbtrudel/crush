import { useId, type ReactNode } from 'react'

import styles from './Settings.module.css'

export interface SettingRowProps {
  title: string
  description?: ReactNode
  // error is the row's refusal, plain text under its description.
  error?: string | null
  children?: ReactNode
}

// SettingRow is one line of a section: its title and description on the
// start side, its controls on the end side.
export function SettingRow({ title, description, error = null, children }: SettingRowProps) {
  const titleId = useId()
  return (
    <div className={styles.setting} role="group" aria-labelledby={titleId}>
      <div className={styles.settingText}>
        <span id={titleId} className={styles.settingTitle}>
          {title}
        </span>
        {description === undefined ? null : <p className={styles.settingDescription}>{description}</p>}
        {error === null ? null : <p className={styles.settingError}>{error}</p>}
      </div>
      {children === undefined ? null : <div className={styles.controls}>{children}</div>}
    </div>
  )
}

// SettingsGroup is a titled run of rows inside a section. Its heading takes
// the keyboard when a control inside the group goes and no row is left to
// hand it to (Ruling R21).
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section className={styles.group} aria-labelledby={titleId}>
      <h4 id={titleId} className={styles.groupTitle} tabIndex={-1}>
        {title}
      </h4>
      {children}
    </section>
  )
}
