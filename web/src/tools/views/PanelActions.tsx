import { useRightPanel } from '../../right/control'
import { absolutePath, baseName, refusedName, workspaceRelative } from '../../right/paths'
import styles from '../Tools.module.css'

export interface PanelActionsProps {
  // path is the tool's file_path: absolute, or relative to the working
  // directory.
  path: string
  // review says the call changed the file with a result that did not fail,
  // so the review tab is offered too.
  review?: boolean
}

// PanelActions offers a file row's file in the side panel: a preview, and
// for a call that changed it, its review. A path outside the working
// directory, a name the gateway refuses, or a page whose bootstrap has not
// named the working directory offers nothing: there is nothing to open, or
// no history path to ask for. Both actions go through the panel's own open,
// which opens the panel if it is closed and moves the focus to the tab.
export default function PanelActions({ path, review = false }: PanelActionsProps) {
  const panel = useRightPanel()
  if (panel === null || panel.workingDir === '' || path === '') {
    return null
  }
  const relative = workspaceRelative(path, panel.workingDir)
  if (relative === null || relative === '' || refusedName(relative)) {
    return null
  }
  const name = baseName(relative)
  return (
    <div className={styles.panelActions}>
      <button
        type="button"
        className={styles.more}
        aria-label={`Open in the side panel: ${name}`}
        onClick={() => panel.open('preview', relative)}
      >
        Open in the side panel
      </button>
      {review ? (
        <button
          type="button"
          className={styles.more}
          aria-label={`Review the changes: ${name}`}
          onClick={() => panel.open('review', absolutePath(relative, panel.workingDir))}
        >
          Review the changes
        </button>
      ) : null}
    </div>
  )
}
