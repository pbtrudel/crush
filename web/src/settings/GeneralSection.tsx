import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { clearDrafts } from '../composer/drafts'
import { useTwoPress } from '../panel/twoPress'
import { useStore } from '../store/store'
import { fontRanges, type FontSizes } from '../theme/fonts'
import type { ThemePreference } from '../theme/theme'
import { expansionChoices, expansionStore, expansionTools, type ExpansionChoice } from '../tools/expansion'
import { toolView } from '../tools/registry'
import { SettingRow, SettingsGroup } from './Section'
import type { SettingsSectionDef, SettingsSectionProps } from './sections'
import styles from './Settings.module.css'

const themes: [ThemePreference, string][] = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'System'],
]

const sizes: [keyof FontSizes, string][] = [
  ['text', 'Text size'],
  ['code', 'Code size'],
  ['terminal', 'Terminal size'],
]

const cardLabels: Record<ExpansionChoice, string> = {
  default: 'Default (collapsed)',
  expanded: 'Expanded',
  collapsed: 'Collapsed',
}

// clearKey is the drafts control's name in the section's one two-press arm.
const clearKey = 'saved-drafts'

function range([low, high]: [number, number]): number[] {
  return Array.from({ length: high - low + 1 }, (_, index) => low + index)
}

function GeneralBody({ services }: SettingsSectionProps) {
  const preference = useSyncExternalStore(services.theme.subscribe, services.theme.get)
  const fonts = useStore(services.fonts, (state) => state)
  const expansion = expansionStore(services.storage)
  const cardChoices = useSyncExternalStore(expansion.subscribe, expansion.get)
  const clear = useTwoPress(useMemo(() => new Set([clearKey]), []))
  const cleared = clear.stateOf(clearKey)
  const clearButton = useRef<HTMLButtonElement>(null)
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (cleared === 'armed') {
      clearButton.current?.focus()
    }
  }, [cleared])
  return (
    <>
      <SettingsGroup title="Appearance">
        <SettingRow title="Theme" description="Light, dark, or the operating system's choice.">
          <div role="radiogroup" aria-label="Theme" className={styles.controls}>
            {themes.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="crush-theme"
                  value={value}
                  checked={preference === value}
                  onChange={() => services.theme.set(value)}
                />{' '}
                {label}
              </label>
            ))}
          </div>
        </SettingRow>
        {sizes.map(([key, label]) => (
          <SettingRow key={key} title={label} description={`${fontRanges[key][0]} to ${fontRanges[key][1]} px.`}>
            <select
              className={styles.select}
              aria-label={label}
              value={String(fonts[key])}
              onChange={(event) => services.fonts.change(key, Number(event.target.value))}
            >
              {range(fontRanges[key]).map((size) => (
                <option key={size} value={String(size)}>
                  {size} px
                </option>
              ))}
            </select>
          </SettingRow>
        ))}
        <SettingRow title="Default sizes" description="Text 14 px, code 11 px, terminal 13 px.">
          <button type="button" className={styles.button} onClick={() => services.fonts.reset()}>
            Reset sizes
          </button>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Tool cards">
        {expansionTools.map((name) => {
          const card = toolView(name).title(name, [])
          return (
            <SettingRow key={name} title={name} description={card === name ? undefined : `${card} cards.`}>
              <select
                className={styles.select}
                aria-label={`${name} card`}
                value={cardChoices[name] ?? 'default'}
                onChange={(event) => expansion.choose(name, event.target.value as ExpansionChoice)}
              >
                {expansionChoices.map((choice) => (
                  <option key={choice} value={choice}>
                    {cardLabels[choice]}
                  </option>
                ))}
              </select>
            </SettingRow>
          )
        })}
      </SettingsGroup>
      <SettingsGroup title="This browser">
        <SettingRow
          title="Saved drafts"
          description="Removes every session's unsent draft from this browser. The draft on screen stays until you send or clear it."
        >
          <button
            ref={clearButton}
            type="button"
            className={styles.button}
            aria-label={
              cleared === 'armed'
                ? 'Confirm clearing every saved draft'
                : cleared === 'failed'
                  ? 'Clearing saved drafts failed'
                  : 'Clear saved drafts'
            }
            onClick={() =>
              clear.press(clearKey, async () => {
                const ok = clearDrafts(services.storage)
                services.toasts.push(
                  ok ? 'info' : 'error',
                  ok ? 'Saved drafts cleared.' : 'This browser refused to clear the drafts.',
                )
                return ok
              })
            }
          >
            {cleared === 'armed' ? 'Clear them' : cleared === 'failed' ? 'Failed' : 'Clear saved drafts'}
          </button>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export const generalSection: SettingsSectionDef = { id: 'general', label: 'General', Body: GeneralBody }
