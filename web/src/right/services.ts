import type { AppState, AppStore } from '../store/app'
import type { Store } from '../store/store'
import type { RightApi } from './api'
import type { FileTreeStore } from './files/tree'

// RightServices is what every tab body reads: the workspace client, the
// app store and the one file tree of the working directory. They live as
// long as the shell, so a body never makes its own.
export interface RightServices {
  api: RightApi
  store: Store<AppState> & AppStore
  // files is the one file tree of the working directory.
  files: FileTreeStore
}
