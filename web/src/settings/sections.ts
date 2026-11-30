import type { ComponentType } from 'react'

import { generalSection } from './GeneralSection'
import { modelsSection } from './ModelsSection'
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

// settingsSections is the dialog's rail, in order. Tasks 15 and 16 of the
// M6 plan add Config and Keyboard shortcuts.
export const settingsSections: readonly SettingsSectionDef[] = [generalSection, modelsSection, systemsSection]
