import type { ComponentType } from 'react'

import type { SettingsSectionId } from './launcher'
import type { SettingsServices } from './services'

export interface SettingsSectionProps {
  services: SettingsServices
}

export interface SettingsSectionDef {
  id: SettingsSectionId
  label: string
  Body: ComponentType<SettingsSectionProps>
}

// settingsSections is the dialog's rail, in order. Tasks 12 to 16 of the
// M6 plan add General, Models and providers, Systems, Config and
// Keyboard shortcuts.
export const settingsSections: readonly SettingsSectionDef[] = []
