import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { RightApi } from './api'

// RightServices is what every tab body reads: the workspace client and
// the app store. They live as long as the tab, so a body never makes its
// own.
export interface RightServices {
  api: RightApi
  store: Store<AppState> & AppStore
}
