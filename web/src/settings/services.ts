import type { Toasts } from '../app/toasts'
import type { SignInLauncher } from '../interactions/signin/launcher'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { FontStore } from '../theme/fonts'
import type { ThemeStore } from '../theme/preference'
import type { ShortcutsLauncher } from '../shortcuts/launcher'
import type { SettingsApi } from './api'
import type { SettingsLauncher } from './launcher'

// SettingsServices is what every settings section reads. The shell builds
// it once; it lives as long as the tab.
export interface SettingsServices {
  api: SettingsApi
  store: Store<AppState> & AppStore
  launcher: SettingsLauncher
  signIn: SignInLauncher
  storage: Storage
  toasts: Toasts
  // The theme and the font sizes are the browser's own (Task 12).
  theme: ThemeStore
  fonts: FontStore
  // shortcuts opens the reference the section's search row reaches.
  shortcuts: ShortcutsLauncher
}
