import type { ComponentType } from 'react'

import { generalSection } from './GeneralSection'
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

// settingsSections is the dialog's rail, in order. Tasks 13 to 16 of the
// M6 plan add Models and providers, Systems, Config and Keyboard
// shortcuts.
export const settingsSections: readonly SettingsSectionDef[] = [generalSection]
