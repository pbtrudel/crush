import type { Toasts } from '../app/toasts'
import type { SignInLauncher } from '../interactions/signin/launcher'
import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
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
}
