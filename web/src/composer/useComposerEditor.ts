import type { LexicalEditor } from 'lexical'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { emptyDraft, type Draft } from './draft'
import { createDraftAutosave, type DraftAutosave } from './draftAutosave'
import { loadDraft, saveDraft } from './drafts'
import { $writeDraft, createComposerEditor, readDraft, registerComposerCore, writeDraft } from './editor/editor'
import { recallTag } from './editor/recallKeys'

export interface ComposerEditor {
  editor: LexicalEditor
  // draft is the editor's content after the last update.
  draft: Draft
  clear(): void
  replace(draft: Draft): void
  // forget drops the session's stored draft, including a debounced write
  // that has not landed.
  forget(): void
}

// useComposerEditor owns one editor for one session's composer. The
// stored draft is written into the editor state before the first render,
// so the composer never paints empty and then fills. Every edit the person
// makes is scheduled in the session's autosave; a recalled prompt is not
// their draft, so the walk never overwrites it. A session switch flushes the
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
    const stopUpdates = editor.registerUpdateListener(({ tags }) => {
      const next = readDraft(editor)
      const key = JSON.stringify(next)
      if (key === last.current) {
        return
      }
      last.current = key
      setDraft(next)
      // A recalled prompt replaces what is on screen, not what was being
      // written: the stashed draft stays in storage. Editing the recalled
      // text is an untagged update and saves normally.
      if (!tags.has(recallTag)) {
        autosave.current?.schedule(next)
      }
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
  const forget = useCallback(() => {
    const save = autosave.current
    if (save === null) {
      saveDraft(storage, session.current, emptyDraft)
      return
    }
    // A debounced write may still hold the delivered draft: replace it with
    // the empty draft and land it now, so no timer or page-hide can put the
    // delivered prompt back.
    save.schedule(emptyDraft)
    save.flush()
  }, [storage])
  return { editor, draft, clear, replace, forget }
}
