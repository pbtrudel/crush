import type { LexicalEditor } from 'lexical'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { emptyDraft, type Draft } from './draft'
import { createDraftAutosave, type DraftAutosave } from './draftAutosave'
import { loadDraft } from './drafts'
import { $writeDraft, createComposerEditor, readDraft, registerComposerCore, writeDraft } from './editor/editor'

export interface ComposerEditor {
  editor: LexicalEditor
  // draft is the editor's content after the last update.
  draft: Draft
  clear(): void
  replace(draft: Draft): void
}

// useComposerEditor owns one editor for one session's composer. The
// stored draft is written into the editor state before the first render,
// so the composer never paints empty and then fills. Every update is
// scheduled in the session's autosave, and a session switch flushes the
// pending edit under the session it belongs to before the next session's
// draft is loaded. StrictMode's second effect registers the same listeners
// again after the first cleanup removed them.
export function useComposerEditor(storage: Storage, sessionId: string | null): ComposerEditor {
  const [initial] = useState(() => loadDraft(storage, sessionId))
  const [editor] = useState(() => {
    const created = createComposerEditor()
    created.update(() => $writeDraft(initial), { discrete: true })
    return created
  })
  const [draft, setDraft] = useState<Draft>(initial)
  const autosave = useRef<DraftAutosave | null>(null)
  const session = useRef(sessionId)
  const last = useRef(JSON.stringify(initial))

  useEffect(() => {
    const save = createDraftAutosave(storage, session.current)
    autosave.current = save
    return () => {
      save.dispose()
      if (autosave.current === save) {
        autosave.current = null
      }
    }
  }, [storage])

  useEffect(() => {
    const core = registerComposerCore(editor)
    const stopUpdates = editor.registerUpdateListener(() => {
      const next = readDraft(editor)
      const key = JSON.stringify(next)
      if (key === last.current) {
        return
      }
      last.current = key
      setDraft(next)
      autosave.current?.schedule(next)
    })
    return () => {
      stopUpdates()
      core()
    }
  }, [editor])

  useLayoutEffect(() => {
    if (session.current === sessionId) {
      return
    }
    // The outgoing session's edit lands under its own id before its draft
    // is replaced with the next session's.
    autosave.current?.setSession(sessionId)
    session.current = sessionId
    const next = loadDraft(storage, sessionId)
    last.current = JSON.stringify(next)
    writeDraft(editor, next)
    setDraft(next)
  }, [editor, sessionId, storage])

  const clear = useCallback(() => writeDraft(editor, emptyDraft), [editor])
  const replace = useCallback((next: Draft) => writeDraft(editor, next), [editor])
  return { editor, draft, clear, replace }
}
