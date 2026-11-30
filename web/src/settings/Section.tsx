import { createContext, useContext, useId, useRef, type ReactNode } from 'react'

import { errorText } from '../app/toasts'
import { land, topDialog, useFocusLeave } from '../interactions/focus'
import type { SettingsServices } from './services'
import styles from './Settings.module.css'

export interface SettingRowProps {
  title: string
  description?: ReactNode
  // error is the row's refusal, plain text under its description.
  error?: string | null
  children?: ReactNode
}

// RowDescription carries the id of the row's description to its controls, so
// a control can be described by the line beside it rather than by a name of
// its own.
const RowDescription = createContext<string | null>(null)

// useRowDescription answers the id of the description of the row the calling
// control is in, for aria-describedby.
export function useRowDescription(): string | undefined {
  return useContext(RowDescription) ?? undefined
}

// SettingRow is one line of a section: its title and description on the
// start side, its controls on the end side.
export function SettingRow({ title, description, error = null, children }: SettingRowProps) {
  const titleId = useId()
  const descriptionId = useId()
  // A row without a description hands its controls nothing to point at, so
  // no aria-describedby can name an id that is not on the page.
  const described = description === undefined ? null : descriptionId
  return (
    <div className={styles.setting} role="group" aria-labelledby={titleId}>
      <div className={styles.settingText}>
        <span id={titleId} className={styles.settingTitle}>
          {title}
        </span>
        {description === undefined ? null : (
          <p id={descriptionId} className={styles.settingDescription}>
            {description}
          </p>
        )}
        {error === null ? null : <p className={styles.settingError}>{error}</p>}
      </div>
      {children === undefined ? null : (
        <RowDescription.Provider value={described}>
          <div className={styles.controls}>{children}</div>
        </RowDescription.Provider>
      )}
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

// actionPerformer builds a section's action runner: it runs one action, says
// it is done when it is, words a refusal the section's own way, and reads the
// section's lists again either way.
export function actionPerformer(services: SettingsServices, refresh: () => void) {
  return (refusal: string, run: () => Promise<unknown>, done?: string) => {
    run()
      .then(() => {
        if (done !== undefined) {
          services.toasts.push('info', done)
        }
      })
      .catch((cause: unknown) => services.toasts.push('error', refusalText(refusal, cause)))
      .finally(refresh)
  }
}

// refusalText words a refused action the settings way: its own sentence
// first, then the gateway's, capitalised and closed with a period when the
// gateway's had no punctuation of its own. A request that never answered
// borrows errorText's reachability sentence (Ruling R24).
export function refusalText(sentence: string, cause: unknown): string {
  const detail = errorText(cause)
  if (detail === '') {
    return sentence
  }
  const cased = detail.charAt(0).toUpperCase() + detail.slice(1)
  return `${sentence} ${/[.!?]$/.test(cased) ? cased : `${cased}.`}`
}

// actionTargets lists where the keyboard goes when a control goes: the
// rest of its own row, then the next rows of its group, then the group's
// heading. It is read while the row still stands, and the hand-back takes
// the first entry still on the page, so a row whose actions changed keeps
// the keyboard and a row that went passes it on (Ruling R21).
function actionTargets(from: HTMLElement): HTMLElement[] {
  const targets: HTMLElement[] = []
  const row = from.closest<HTMLElement>('[role="group"]')
  const section = from.closest<HTMLElement>('section')
  if (row !== null) {
    for (const button of row.querySelectorAll<HTMLElement>('button')) {
      if (button !== from) {
        targets.push(button)
      }
    }
  }
  if (row !== null && section !== null) {
    const rows = [...section.querySelectorAll<HTMLElement>('[role="group"]')]
    for (const next of rows.slice(rows.indexOf(row) + 1)) {
      const button = next.querySelector<HTMLElement>('button')
      if (button !== null) {
        targets.push(button)
      }
    }
    const heading = section.querySelector<HTMLElement>('h4')
    if (heading !== null) {
      targets.push(heading)
    }
  }
  return targets
}

// SettingsButton is one row's control. A control that goes while it holds
// the keyboard hands it back into the section, not to the page (Ruling
// R21): only when the focus is still nowhere, and only while a dialog
// stands.
export function SettingsButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick(): void
  children: ReactNode
}) {
  const node = useRef<HTMLButtonElement>(null)
  useFocusLeave(node, (held) => {
    if (!held) {
      return
    }
    const from = node.current
    const targets = from === null ? [] : actionTargets(from)
    queueMicrotask(() => {
      const focus = document.activeElement
      if (focus !== null && focus !== document.body) {
        return
      }
      if (topDialog() === null) {
        return
      }
      land(targets.find((target) => target.isConnected) ?? null)
    })
  })
  return (
    <button ref={node} type="button" className={styles.button} aria-label={label} onClick={onClick}>
      {children}
    </button>
  )
}
