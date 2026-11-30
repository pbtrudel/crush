import { Component, Suspense, lazy, useId, type ReactNode } from 'react'

import Modal from '../interactions/Modal'
import type { SettingsRequest } from './launcher'
import type { SettingsSectionDef } from './sections'
import type { SettingsServices } from './services'
import styles from './Settings.module.css'

// The dialog's inside is a chunk of its own; the Modal around it is first
// paint, so the shell goes inert and the opener is recorded in the commit
// that opens it, before the chunk has loaded.
const SettingsDialog = lazy(() => import('./SettingsDialog'))

class DialogBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p className={styles.note}>Settings could not load. Reload the page to try again.</p>
    }
    return this.props.children
  }
}

export interface SettingsHostProps {
  services: SettingsServices
  request: SettingsRequest
  // sections replaces the rail in a test.
  sections?: readonly SettingsSectionDef[]
}

export default function SettingsHost({ services, request, sections }: SettingsHostProps) {
  const titleId = useId()
  return (
    <Modal labelledBy={titleId} wide onEscape={() => services.launcher.close()}>
      <div className={styles.panel} data-settings-dialog="">
        <h2 id={titleId} className={styles.navTitle} tabIndex={-1}>
          Settings
        </h2>
        <DialogBoundary>
          <Suspense fallback={<p className={styles.note}>Loading settings…</p>}>
            <SettingsDialog services={services} request={request} sections={sections} />
          </Suspense>
        </DialogBoundary>
      </div>
    </Modal>
  )
}
