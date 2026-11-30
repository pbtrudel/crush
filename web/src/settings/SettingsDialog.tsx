import { useEffect, useId, useRef } from 'react'

import type { SettingsRequest } from './launcher'
import { settingsSections, type SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import styles from './Settings.module.css'

// settingsMarker is the budget check's marker for this lazy chunk.
export const settingsMarker = 'crush-lazy:settings'

export interface SettingsDialogProps {
  services: SettingsServices
  request: SettingsRequest
  sections?: readonly SettingsSectionDef[]
}

// SettingsDialog is the inside of the settings Modal: the rail, the close
// control and the active section. The section on screen is the
// launcher's, so a toast action or the shortcuts key can open it on one.
export default function SettingsDialog({ services, request, sections = settingsSections }: SettingsDialogProps) {
  const active = sections.find((section) => section.id === request.section) ?? sections[0]
  const activeCell = useRef<HTMLButtonElement>(null)
  const sectionTitleId = useId()
  // A chunk already loaded mounts with the Modal, which focuses the cell
  // marked data-autofocus. A first open loads it after the Modal focused
  // its own root: once the rail exists, the active cell takes the focus,
  // once (StrictMode's second run finds the focus already moved).
  useEffect(() => {
    const dialog = activeCell.current?.closest<HTMLElement>('[role="dialog"]')
    if (dialog !== null && document.activeElement === dialog) {
      activeCell.current?.focus()
    }
  }, [])
  if (active === undefined) {
    return <p className={styles.note} data-marker={settingsMarker}>Nothing to set yet.</p>
  }
  const Body = active.Body
  return (
    <>
      <nav className={styles.nav} aria-label="Settings sections" data-marker={settingsMarker}>
        <div className={styles.navList}>
          {sections.map((section) => (
            <button
              key={section.id}
              ref={section.id === active.id ? activeCell : undefined}
              data-autofocus={section.id === active.id ? '' : undefined}
              type="button"
              className={styles.navCell}
              aria-current={section.id === active.id ? 'page' : undefined}
              onClick={() => services.launcher.select(section.id)}
            >
              {section.label}
            </button>
          ))}
        </div>
      </nav>
      <div className={styles.header}>
        <button type="button" className={styles.close} aria-label="Close settings" onClick={() => services.launcher.close()}>
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      <section className={styles.options} aria-labelledby={sectionTitleId} tabIndex={-1}>
        <h3 id={sectionTitleId} className={styles.sectionTitle}>
          {active.label}
        </h3>
        <Body services={services} />
      </section>
    </>
  )
}
