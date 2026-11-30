import type { ComponentType } from 'react'

import { configSection } from './ConfigSection'
import { generalSection } from './GeneralSection'
import { modelsSection } from './ModelsSection'
import { shortcutsSection } from './ShortcutsSection'
import { systemsSection } from './SystemsSection'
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

// settingsSections is the dialog's rail, in order.
export const settingsSections: readonly SettingsSectionDef[] = [
  generalSection,
  modelsSection,
  systemsSection,
  configSection,
  shortcutsSection,
]
