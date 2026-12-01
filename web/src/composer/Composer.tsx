import { clsx } from 'clsx'
import { CLEAR_HISTORY_COMMAND, COMMAND_PRIORITY_CRITICAL, PASTE_COMMAND } from 'lexical'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import type { SessionStatus } from '../api/wire'
import { useToasts } from '../app/toasts'
import Attachments from './Attachments'
import { addFiles, namesOnly, refusalText, type PendingFile } from './attachments'
import { draftText, emptyDraft, isDraftEmpty, leadingCommand, remainderAfter, shellCommandOf, type Draft } from './draft'
import { loadDraft, saveDraft } from './drafts'
import { ContentEditable } from './editor/ContentEditable'
import editorStyles from './editor/Editor.module.css'
import { readDraft } from './editor/editor'
import { isComposingKey, registerSubmitKeys } from './editor/keymap'
import { registerRecallKeys } from './editor/recallKeys'
import QueueStrip from './QueueStrip'
import { createRecall } from './recall'
import { highlighted, validHighlight } from './triggers/menu'
import type { MenuKeys } from './triggers/menuKeys'
import { $replaceTrigger } from './triggers/projection'
import { optionId, type ComposerPick, type MenuItem, type PickEditor, type TriggerSource } from './triggers/types'
import { useTriggerMenu } from './triggers/useTriggerMenu'
import { useComposerEditor } from './useComposerEditor'
import styles from './Composer.module.css'

// The menu is a chunk of its own: the composer names its options without
// loading the component that draws them.
const TriggerMenu = lazy(() => import('./triggers/TriggerMenu'))

// noSources is the empty source list, one value so its identity is stable.
const noSources: readonly TriggerSource[] = []

// noHistory is the empty recall list, one value so an empty list keeps its
// identity between renders.
const noHistory: readonly string[] = []

// Submission is one send: the draft, and the files attached to it.
export interface Submission {
  draft: Draft
  files: File[]
}

export interface ComposerProps {
  sessionId: string | null
  status: SessionStatus | undefined
  queued: string[]
  agentReady: boolean
  storage: Storage
  // history is the session's prompts, newest first, for the arrow keys to
  // walk.
  history?: readonly string[]
  // sources are the / and @ groups; none means no menu ever opens.
  sources?: readonly TriggerSource[]
  // onPick acts on a picked item; editor swaps the typed trigger.
  onPick?(pick: ComposerPick, editor: PickEditor): void
  // runPending is the rendered answer to "is a request in flight for this
  // session": a prompt, a command run or the log's retry. It drives
  // aria-busy and the Send button. The guard itself reads isRunPending,
  // which is authoritative between renders.
  runPending?: boolean
  // isRunPending answers the same question from live state. It is read on
  // every key, so a key that arrives before the next render still sees the
  // request that just started.
  isRunPending?(): boolean
  onSubmit(submission: Submission): Promise<boolean>
  onStop(): void
  onClearQueue(): void
  // wasOpenedByMe answers whether this composer's first send or run opened
  // the session, from the container's live state. The rail switch and the
  // send's success read it, so they never depend on a state update having
  // committed beside the selection: the container sets a ref before the
  // store's sync-lane selection commits, and this answer is already true.
  wasOpenedByMe?(id: string): boolean
  // toolbar holds the pickers; above holds the cards that sit over the
  // editor.
  toolbar?: ReactNode
  above?: ReactNode
  // onEscape closes a card above the editor, and answers whether it did.
  // It is called only for a key that arrives from inside the composer
  // (the editor or the card) and that no inner handler (the menu, the
  // argument form) already took. A key it acted on is taken, so the
  // session panel's overlay does not close on the same press (Ruling R11).
  onEscape?(): boolean
  // focusEditor is a counter the container bumps when a card hid while
  // another stayed open (the plan handoff over a side answer): the editor
  // takes the focus back just as it does when the last card closes.
  focusEditor?: number
  // fileRequest is a counter: each change opens the file chooser, as the
  // / menu's Open File Picker does.
  fileRequest?: number
  // concealed hides the composer while an approval or question card
  // stands in for it. It is a class, never an unmount: the editor keeps
  // its draft, its selection, its attachments and its undo history.
  concealed?: boolean
}

// canSend says whether a draft has something to send: text, a leading
// command chip (a lone /goal asks for the status or resumes the goal), or
// a ! command with something after the !. The gateway refuses a prompt
// with no text, so a draft of blanks or a lone skill waits.
function canSend(draft: Draft): boolean {
  const shell = shellCommandOf(draft)
  if (shell !== null) {
    return shell !== ''
  }
  return leadingCommand(draft) !== null || (!isDraftEmpty(draft) && draftText(draft) !== '')
}

// isRunPick says a pick starts a turn (a command, an MCP prompt or a Crush
// action) rather than editing the draft in place. A run keeps its typed
// trigger until it succeeds, so its token stays shut.
function isRunPick(pick: ComposerPick): boolean {
  return pick.kind === 'command' || pick.kind === 'mcp' || pick.kind === 'action'
}

// sameDraft compares two normalized drafts by what they contain.
function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// droppedFiles splits one drop into the files to attach and the folders to
// refuse. A browser lists a dropped folder as a directory-backed item, and
// attaching the folder entry itself would send an empty file named after
// it. A synthetic drop without items falls back to its file list.
function droppedFiles(dataTransfer: DataTransfer): { files: File[]; folders: string[] } {
  const items = dataTransfer.items === undefined ? [] : Array.from(dataTransfer.items)
  if (items.length === 0) {
    return { files: [...dataTransfer.files], folders: [] }
  }
  const files: File[] = []
  const folders: string[] = []
  for (const item of items) {
    if (item.kind !== 'file') {
      continue
    }
    const entry = item.webkitGetAsEntry?.()
    if (entry?.isDirectory === true) {
      folders.push(item.getAsFile()?.name ?? entry.name)
      continue
    }
    const file = item.getAsFile()
    if (file !== null) {
      files.push(file)
    }
  }
  return { files, folders }
}

export default function Composer({
  sessionId,
  status,
  queued,
  agentReady,
  storage,
  history = noHistory,
  sources,
  onPick,
  runPending = false,
  isRunPending,
  onSubmit,
  onStop,
  onClearQueue,
  wasOpenedByMe,
  toolbar,
  above,
  onEscape,
  focusEditor,
  fileRequest,
  concealed = false,
}: ComposerProps) {
  const { editor, draft, clear, replace, forget } = useComposerEditor(storage, sessionId)
  const toasts = useToasts()
  // The files live in state for the render and in a ref for the handlers
  // that outlive it (the paste command, the submit). Every write sets both.
  const [files, setFiles] = useState<PendingFile[]>([])
  const filesRef = useRef<PendingFile[]>([])
  const [dropping, setDropping] = useState(false)
  // dragDepth counts the dragenter/dragleave pairs a file drag fires over
  // the card, children included. Safari sends no usable relatedTarget on
  // dragleave, so the depth is what tells a child crossing (never below 1)
  // from a real exit (back to 0).
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const nextFileId = useRef(0)
  const seenFileRequest = useRef(fileRequest)
  useEffect(() => {
    if (fileRequest === undefined || fileRequest === seenFileRequest.current) {
      return
    }
    seenFileRequest.current = fileRequest
    fileInput.current?.click()
  }, [fileRequest])

  const writeFiles = useCallback((next: PendingFile[]) => {
    filesRef.current = next
    setFiles(next)
  }, [])

  // attach adds the files that fit and says which ones did not. The refusals
  // are toasted outside any state updater: StrictMode runs an updater twice.
  const attach = useCallback(
    (incoming: readonly File[]) => {
      const { next, refused } = addFiles(filesRef.current, incoming, () => `file-${(nextFileId.current += 1)}`)
      writeFiles(next)
      for (const refusal of refused) {
        toasts.push('info', refusalText(refusal))
      }
    },
    [toasts, writeFiles],
  )
  const attachRef = useRef(attach)
  attachRef.current = attach
  // wasOpenedByMeNow carries the container's live answer into the rail
  // effect and the send's success: a state value read there could lag the
  // sync-lane selection by a commit.
  const wasOpenedByMeNow = useRef(wasOpenedByMe)
  wasOpenedByMeNow.current = wasOpenedByMe

  // The rail belongs to the session its files were picked in: a switch
  // starts the next session's rail empty, so no file of one session can
  // ride out with another session's prompt. The one exception is the switch
  // a first send or run caused: the session it just opened inherits the
  // rail, and the files added while that send was in flight stay in it. The
  // thumbnails revoke their blob URLs as they leave.
  const railSession = useRef(sessionId)
  useEffect(() => {
    const previous = railSession.current
    if (previous === sessionId) {
      return
    }
    railSession.current = sessionId
    const carried =
      previous === null && sessionId !== null && wasOpenedByMeNow.current?.(sessionId) === true
    if (!carried && filesRef.current.length > 0) {
      writeFiles([])
    }
  }, [sessionId, writeFiles])

  // carryInto moves the text typed during a first send into the session
  // that send created, the way the rail carries its files. Only the part
  // after the submitted draft goes, so a sent prompt never reappears, and
  // ~new is left empty.
  const carryInto = useCallback(
    (id: string, remainder: Draft) => {
      saveDraft(storage, null, emptyDraft)
      if (isDraftEmpty(remainder)) {
        return
      }
      saveDraft(storage, id, remainder)
      replace(remainder)
    },
    [replace, storage],
  )
  // carryPending holds a first send's remainder while the switch to the
  // session it created has not rendered. The remainder is read from the
  // ~new editor at success, before the switch flushes or forgets it. This
  // layout effect runs after the editor's own and moves it into the new
  // session.
  const carryPending = useRef<Draft | null>(null)
  useLayoutEffect(() => {
    if (carryPending.current === null || sessionId === null) {
      return
    }
    const remainder = carryPending.current
    carryPending.current = null
    if (wasOpenedByMeNow.current?.(sessionId) === true) {
      carryInto(sessionId, remainder)
    }
  }, [carryInto, sessionId])

  // A paste that carries only files attaches them. A clipboard that carries
  // text beside the file (a copied image often comes with a URL or some alt
  // text) is a text paste: the plain-text binding below pastes its text and
  // no file is attached. It runs at the editor priority, below this one.
  useEffect(
    () =>
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const clipboard = (event as ClipboardEvent).clipboardData
          const list = clipboard?.files
          if (list === undefined || list === null || list.length === 0) {
            return false
          }
          const pasted = [...list]
          const text = typeof clipboard?.getData === 'function' ? clipboard.getData('text/plain') : ''
          // Finder and Explorer put the selected files' names in the text
          // beside the files: that paste is the files, with no text. Any
          // other text is a text paste, and the plain-text binding takes it.
          if (text.trim() !== '' && !namesOnly(text, pasted)) {
            return false
          }
          event.preventDefault()
          attachRef.current(pasted)
          return true
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    [editor],
  )

  // A file drag that ends anywhere resets the highlight, and one that ends
  // outside the composer would otherwise let the browser open the dropped
  // file in the tab: the window guard prevents both defaults, so a near
  // miss does nothing at all. The listeners live and die with this effect,
  // so StrictMode's second mount leaves exactly one set.
  useEffect(() => {
    const guard = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) {
        return
      }
      if (event.type === 'drop') {
        dragDepth.current = 0
        setDropping(false)
        if (event.defaultPrevented) {
          return
        }
      }
      event.preventDefault()
    }
    const end = () => {
      dragDepth.current = 0
      setDropping(false)
    }
    window.addEventListener('dragover', guard)
    window.addEventListener('drop', guard)
    window.addEventListener('dragend', end)
    return () => {
      window.removeEventListener('dragover', guard)
      window.removeEventListener('drop', guard)
      window.removeEventListener('dragend', end)
    }
  }, [])

  // The hook returns a new object on every render; only these members are
  // stable, and the registration effects below may depend on them alone.
  const { state: menuState, stateRef, onHit, move, hover, close, dismiss } = useTriggerMenu(sources ?? noSources)
  const menuId = useId()
  // menuMounted says the lazy menu is in the DOM, so aria-controls and
  // aria-activedescendant never name an id that is not there yet.
  const [menuMounted, setMenuMounted] = useState(false)
  const onMenuMount = useCallback(() => setMenuMounted(true), [])
  useEffect(() => {
    if (!menuState.open) {
      setMenuMounted(false)
    }
  }, [menuState.open])
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick
  // isRunPendingRef carries the container's live answer for this session, so
  // a key that arrives before the next render is still refused.
  const isRunPendingRef = useRef(isRunPending)
  isRunPendingRef.current = isRunPending

  const pickItem = useCallback(
    (item: MenuItem) => {
      const hit = stateRef.current.hit
      if (isRunPick(item.pick)) {
        // A run keeps its typed trigger in the draft until it succeeds, so
        // the token stays shut: a focus return or a caret move must not
        // reopen the menu on text that was already picked. A second pick
        // during the run is ignored rather than queued.
        dismiss()
        if (isRunPendingRef.current?.() === true) {
          return
        }
      } else {
        close()
      }
      if (hit === null) {
        return
      }
      onPickRef.current?.(item.pick, {
        replace: (part) => {
          // Lexical's update answers nothing, so the span guard's answer is
          // carried out of the update by hand: a pick handler that awaits
          // needs to know whether its trigger is still there.
          let replaced = false
          editor.update(
            () => {
              replaced = $replaceTrigger(hit, part)
            },
            { discrete: true },
          )
          return replaced
        },
        token: () => `${hit.trigger}${hit.query}`,
      })
    },
    [editor, close, dismiss, stateRef],
  )

  const menuKeys = useMemo<MenuKeys>(
    () => ({
      isOpen: () => stateRef.current.open,
      move,
      pick: () => {
        const item = highlighted(stateRef.current)
        if (item !== null) {
          pickItem(item)
        }
      },
      // Escape dismisses: the token stays shut until it changes. The
      // keyboard focus and the caret never left the editor, and calling
      // editor.focus() here would fire an update that reopens the menu on
      // the trigger still in the draft.
      close: dismiss,
    }),
    [move, dismiss, stateRef, pickItem],
  )

  // The walk reads the latest list through a ref, so a new list never
  // rebuilds it, and a streamed reply never touches it.
  const historyRef = useRef(history)
  historyRef.current = history
  const [recall] = useState(() => createRecall(() => historyRef.current))
  useEffect(() => registerRecallKeys(editor, recall), [editor, recall])

  // The composer stays mounted while the session changes, so the walk and
  // the editor's undo history start again with the next session's prompts:
  // no recalled prompt, and no undo step, may cross a switch.
  useEffect(() => {
    recall.reset()
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
  }, [editor, recall, sessionId])

  // A card that closes (the argument form's Run, Cancel or Escape) gives
  // the focus back to the editor: the pick started there, and the caret
  // must not fall to the page. The root takes the DOM focus first, then
  // Lexical restores the selection it held while the card was open.
  const cardOpenNow = above != null
  const cardOpen = useRef(cardOpenNow)
  useEffect(() => {
    if (cardOpen.current && !cardOpenNow) {
      editor.getRootElement()?.focus()
      editor.focus()
    }
    cardOpen.current = cardOpenNow
  }, [cardOpenNow, editor])

  // A card that hid while another stayed open cannot rely on the effect
  // above: above is still set. The container's signal focuses the editor
  // the same way, after the hidden card's focused button has gone.
  const focusSignal = useRef(focusEditor)
  useEffect(() => {
    if (focusEditor === undefined || focusEditor === focusSignal.current) {
      return
    }
    focusSignal.current = focusEditor
    editor.getRootElement()?.focus()
    editor.focus()
  }, [editor, focusEditor])

  // The undo history, the trigger listener and the menu keys are one lazy
  // chunk. Each effect run owns its import, so StrictMode's first run,
  // cleaned up before the chunk arrives, registers nothing. Only the editor
  // decides when it runs: a keystroke or a streamed delta must never
  // rebuild the history, so every handler here is stable.
  useEffect(() => {
    let live = true
    let unregister: (() => void) | null = null
    void import('./editor/extras').then(({ registerExtras }) => {
      if (live) {
        unregister = registerExtras(editor, { onTrigger: onHit, menu: menuKeys })
      }
    })
    return () => {
      live = false
      unregister?.()
    }
  }, [editor, onHit, menuKeys])

  // A send is pending per target session, so a prompt waiting in one
  // session never blocks the next one.
  const [sending, setSending] = useState<ReadonlySet<string | null>>(() => new Set())
  const inFlight = useRef(new Set<string | null>())
  const hintId = useId()
  const running = status === 'running' || status === 'pending_interaction'
  const busy = sending.has(sessionId) || runPending
  const ready = agentReady && canSend(draft) && !busy
  // A ! draft is a shell command, not a prompt: the card says so with its
  // border, a badge, a Run button and the shell's own hint.
  const shell = shellCommandOf(draft) !== null
  // currentSession follows the selection; the submit below captures the
  // session it sent for, so a send that finishes after a switch clears the
  // session it belongs to, not the one on screen.
  const currentSession = useRef(sessionId)
  currentSession.current = sessionId
  // concealedNow carries the concealment into the editor's key binding and
  // the submit, which outlive a render: a hidden composer takes no Enter.
  const concealedNow = useRef(concealed)
  concealedNow.current = concealed
  // mounted guards the success handler: a composer that unmounted while its
  // send was in flight must not write to the editor it left behind.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const submitRef = useRef<() => void>(() => undefined)
  submitRef.current = () => {
    const target = sessionId
    // A hidden composer sends nothing: a card has taken its place, and a
    // key that still reaches the editor (a stale binding, a synthetic one)
    // is not the person's send.
    if (concealedNow.current) {
      return
    }
    // A run in flight owns the session: its trigger is not a prompt, and a
    // second Enter must not turn it into one. The container's live answer is
    // read here, not a value the last render left behind.
    if (isRunPendingRef.current?.() === true || inFlight.current.has(target)) {
      return
    }
    const submitted = readDraft(editor)
    if (!agentReady || !canSend(submitted)) {
      return
    }
    const sentFiles = filesRef.current
    inFlight.current.add(target)
    setSending(new Set(inFlight.current))
    void onSubmit({ draft: submitted, files: sentFiles.map((entry) => entry.file) })
      .then((sent) => {
        if (!sent) {
          return
        }
        const home = currentSession.current === target
        // A first send's switch to the session it created is still the same
        // rail: the files the send delivered leave it, and those added
        // while it was in flight stay for the session they were meant for.
        const created =
          currentSession.current !== null && wasOpenedByMeNow.current?.(currentSession.current) === true
        const sameRail = mounted.current && (home || (target === null && created))
        if (sameRail && sentFiles.length > 0) {
          // Clear only the files the send delivered: one added while it was
          // in flight stays in the rail, as text typed in flight stays in
          // the editor.
          const sentIds = new Set(sentFiles.map((entry) => entry.id))
          writeFiles(filesRef.current.filter((entry) => !sentIds.has(entry.id)))
        }
        // A first send that created its session carries the text typed
        // during it, like the files above: only the part after the
        // submitted draft goes to the session, and ~new is left empty.
        if (mounted.current && target === null) {
          const opened = currentSession.current
          const remainder = home
            ? remainderAfter(readDraft(editor), submitted)
            : remainderAfter(loadDraft(storage, null), submitted)
          if (opened !== null && wasOpenedByMeNow.current?.(opened) === true) {
            carryInto(opened, remainder)
          } else if (home) {
            // The selection has not rendered yet; the layout effect above
            // moves the remainder once the switch has happened.
            carryPending.current = remainder
          }
        }
        if (mounted.current && home) {
          // Clear only what the send delivered: text typed while it was in
          // flight stays where it is.
          if (sameDraft(readDraft(editor), submitted)) {
            // A recalled entry was sent: put the person's own stashed draft
            // back instead of letting the clear forget it.
            const stashed = recall.takeStash(submitted)
            clear()
            // The sent prompt is gone from the editor, so undo must not be
            // able to bring it back.
            editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
            if (stashed !== null) {
              replace(stashed)
              saveDraft(storage, target, stashed)
            } else {
              // The delivered draft is not the person's to keep: forget it
              // now, so even a closed tab cannot bring it back.
              forget()
            }
          } else if (recall.dropStash(submitted)) {
            // The delivered prompt is the one the walk stashed, and the
            // editor shows a recalled entry: forget it and the stored
            // draft, so it cannot come back through the arrows or storage.
            forget()
          }
          editor.focus()
          return
        }
        // The switch or the unmount already flushed the submitted draft
        // under its own id; drop it there, so that session starts clean.
        if (sameDraft(loadDraft(storage, target), submitted)) {
          saveDraft(storage, target, emptyDraft)
        }
      })
      .finally(() => {
        inFlight.current.delete(target)
        setSending(new Set(inFlight.current))
      })
  }

  useEffect(
    () =>
      registerSubmitKeys(editor, {
        canSubmit: () =>
          !concealedNow.current &&
          !inFlight.current.has(currentSession.current) &&
          isRunPendingRef.current?.() !== true,
        submit: () => submitRef.current(),
      }),
    [editor],
  )

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    submitRef.current()
  }

  // The form is the drop zone: a file dragged anywhere over the card
  // highlights it. The depth pairs entering and leaving each element, so
  // moving onto a child never clears the highlight; only a drag that really
  // leaves the composer does.
  const onDragEnter = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer.types.includes('Files')) {
      return
    }
    event.preventDefault()
    dragDepth.current += 1
    setDropping(true)
  }
  const onDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault()
      setDropping(true)
    }
  }
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) {
      setDropping(false)
    }
  }
  const endDrag = () => {
    dragDepth.current = 0
    setDropping(false)
  }
  const onDrop = (event: DragEvent<HTMLFormElement>) => {
    endDrag()
    const dropped = droppedFiles(event.dataTransfer)
    if (dropped.files.length === 0 && dropped.folders.length === 0) {
      return
    }
    event.preventDefault()
    for (const folder of dropped.folders) {
      toasts.push('info', `${folder} is a folder.`)
    }
    if (dropped.files.length > 0) {
      attach(dropped.files)
    }
  }

  // Escape reaches this handler only from a descendant of the composer, so
  // the drawer and the toasts keep their own Escape. An inner card or the
  // trigger menu that already used the key calls preventDefault, and an
  // IME's Escape is never a dismissal. A card the handler closed takes the
  // key too, so a layer under the composer (the session panel's overlay)
  // does not act on the same press (Ruling R11).
  const onComposerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (concealed || event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) {
      return
    }
    if (onEscape?.() === true) {
      event.preventDefault()
    }
  }

  // Only a ready, rendered option can be active: a pending refinement
  // keeps its stale rows on screen but points at none of them.
  const activeHighlight = menuMounted ? validHighlight(menuState.highlight, menuState.groups) : null
  const activeOption =
    menuState.open && activeHighlight !== null
      ? optionId(menuId, activeHighlight.source, activeHighlight.index)
      : undefined

  return (
    // The cards above the editor (argument forms, the plan handoff) carry
    // forms of their own, and a form may not nest in another, so they sit
    // beside the composer's form rather than inside it.
    <div
      className={clsx(styles.composer, concealed && styles.concealed)}
      data-composer=""
      data-concealed={concealed ? 'true' : 'false'}
      onKeyDown={onComposerKeyDown}
    >
      {above}
      <QueueStrip queued={queued} onClear={onClearQueue} />
      <form
        className={styles.form}
        aria-label="Composer"
        aria-busy={busy}
        onSubmit={onFormSubmit}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDragEnd={endDrag}
        onDrop={onDrop}
      >
        <div className={clsx(styles.card, dropping && styles.dropping, shell && styles.shell)}>
          <Attachments
            files={files}
            onRemove={(id) => writeFiles(filesRef.current.filter((entry) => entry.id !== id))}
          />
          <Suspense fallback={null}>
            {menuState.open ? (
              <TriggerMenu
                id={menuId}
                state={menuState}
                onHover={hover}
                onPick={pickItem}
                onMount={onMenuMount}
                onReturnFocus={() => {
                  // The root takes the DOM focus first, then Lexical restores
                  // the caret it held; this is the card close's focus path.
                  editor.getRootElement()?.focus()
                  editor.focus()
                }}
              />
            ) : null}
          </Suspense>
          <div className={clsx(editorStyles.wrap, styles.editor)}>
            <ContentEditable
              editor={editor}
              editable
              className={editorStyles.root}
              aria-label="Message"
              aria-placeholder="Ask Crush to do something"
              aria-describedby={hintId}
              aria-autocomplete="list"
              aria-controls={menuState.open && menuMounted ? menuId : undefined}
              aria-activedescendant={activeOption}
            />
            {isDraftEmpty(draft) ? (
              <span className={editorStyles.placeholder} aria-hidden="true">
                Ask Crush to do something
              </span>
            ) : null}
          </div>
          <div className={styles.toolbar}>
            <div className={styles.tools}>
              {shell ? <span className={styles.shellBadge}>Shell</span> : null}
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                aria-label="Attach files"
                onChange={(event) => {
                  attach([...(event.target.files ?? [])])
                  event.target.value = ''
                }}
              />
              <button type="button" className={styles.tool} onClick={() => fileInput.current?.click()}>
                Attach
              </button>
              {toolbar}
            </div>
            {running ? (
              <button type="button" className={styles.stop} onClick={onStop}>
                Stop
              </button>
            ) : null}
            <button
              type="submit"
              className={styles.send}
              disabled={!ready}
              title={agentReady ? undefined : 'Crush is starting'}
            >
              {shell ? 'Run' : running ? 'Queue' : 'Send'}
            </button>
          </div>
        </div>
        <p id={hintId} className={styles.hint}>
          {shell ? 'Enter runs the command in the working directory' : 'Enter to send, Shift+Enter for a new line'}
        </p>
      </form>
    </div>
  )
}
