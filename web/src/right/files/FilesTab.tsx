import { useEffect, useMemo, useRef, useState } from 'react'

import { useStore } from '../../store/store'
import type { TabBodyProps } from '../bodies'
import { baseName } from '../paths'
import FileTree from './FileTree'
import { visibleRows } from './rows'
import styles from './FilesTab.module.css'

// FilesTab is the file tree of the working directory. Its state lives in
// the shell's tree store: there is one working directory, so the tree
// survives the tab closing and the session changing.
export default function FilesTab({ sessionId, services, open }: TabBodyProps) {
  const tree = services.files
  const state = useStore(tree, (current) => current)
  const workingDir = useStore(services.store, (current) => current.bootstrap?.working_dir ?? '')
  const revision = useStore(services.store, (current) => current.sessionData[sessionId]?.filesRevision ?? 0)
  const [opened, setOpened] = useState<string | null>(null)
  const seen = useRef(revision)

  useEffect(() => {
    void tree.load('')
  }, [tree])

  // A file event or a run's end can add, rename or delete files, so the
  // levels on screen are read again. The revision the tab opened with is
  // covered by the load above.
  useEffect(() => {
    if (seen.current === revision) {
      return
    }
    seen.current = revision
    void tree.refresh()
  }, [revision, tree])

  const rows = useMemo(() => visibleRows(state), [state])
  const openFile = (path: string) => {
    setOpened(path)
    open('preview', path)
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <span className={styles.path} title={workingDir}>
          {baseName(workingDir) || workingDir}
        </span>
        <button
          type="button"
          className={styles.tool}
          aria-label="Refresh the file tree"
          title="Refresh the file tree"
          onClick={() => void tree.refresh()}
        >
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <div className={styles.body}>
        <FileTree
          rows={rows}
          label="Workspace files"
          selectedPath={opened}
          onToggle={tree.toggle}
          onOpen={openFile}
          onRetry={(path) => void tree.load(path)}
        />
      </div>
    </div>
  )
}
