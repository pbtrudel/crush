import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { clsx } from 'clsx'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { SessionStatus, WebError } from '../api/wire'
import { useToasts } from '../app/toasts'
import MessageView, { drawsNothing } from '../chat/MessageView'
import { finishOf, messageParts } from '../chat/parts'
import { isTurnActive } from '../chat/toolStatus'
import { turnFooters } from '../chat/turns'
import { useResults } from '../chat/useResults'
import UsageSummary, { type Usage } from '../chat/UsageSummary'
import { land } from '../interactions/focus'
import { useSessionPanel } from '../panel/control'
import SessionPanelHost from '../panel/SessionPanelHost'
import SessionPanelToggle from '../panel/SessionPanelToggle'
import RightToggle from '../right/RightToggle'
import type { WireMessage } from '../store/app'
import { ToolEnvironmentContext } from '../tools/environment'
import AgentViewer from './AgentViewer'
import { AgentViewerContext, type AgentViewerRequest } from './agentViewer'
import EndOfTurn, { retryReason } from './EndOfTurn'
import type { FollowHold } from './followHold'
import ReplyStatus from './ReplyStatus'
import { ConversationRevealContext, callNotOnScreen, type ConversationReveal } from './reveal'
import { anchoredScrollTop, isAtEnd, prependedCount } from './scroll'
import TurnRail from './TurnRail'
import { turnMarks, type TurnMark } from './turns'
import styles from './Conversation.module.css'

export interface ConversationProps {
  sessionId: string | null
  title: string
  messages: WireMessage[]
  hasMore: boolean
  loadingOlder: boolean
  error?: string | null
  // status is the session row's run state; it decides which turn is live.
  status?: SessionStatus
  // usage is the session's context and cost, for the header.
  usage?: Usage | null
  // followHold carries the reader's expansions; without one the log
  // follows every mutation while pinned, as before.
  followHold?: FollowHold
  // endOfTurn is the session's error and the retry the container offers;
  // without it the log draws neither row.
  endOfTurn?: { error: WebError | null; onRetry: (() => void) | null; onDismissError(): void }
  onLoadOlder(): void
}

const untitled = 'Untitled session'

// edgeKey is row 0, the history edge, so a message id never collides with
// it.
const edgeKey = 'history-edge'

// estimatedRowHeight is a guess for a row not measured yet. Only rows near
// the view are ever measured, so the spacer's height is partly a guess.
const estimatedRowHeight = 120

// Shape is what the last commit left: the row keys, the scroll top and
// where the first message started, which is what a prepend is measured
// against.
interface Shape {
  keys: string[]
  scrollTop: number
  firstStart: number
}

// focusedIndex is the row index of the element that holds the focus inside
// the log, or null when the focus is elsewhere or on the log itself. The
// row's key is read from the live DOM and resolved against the current
// keys, so an appended row, a prepended page or a filtered message cannot
// leave the index stale.
function focusedIndex(element: HTMLElement | null, keys: readonly string[]): number | null {
  if (element === null) {
    return null
  }
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !element.contains(active)) {
    return null
  }
  const row = active.closest<HTMLElement>('[data-key]')
  if (row === null || !element.contains(row)) {
    return null
  }
  const key = row.dataset.key
  if (key === undefined) {
    return null
  }
  if (key === edgeKey) {
    return 0
  }
  const index = keys.indexOf(key)
  return index === -1 ? null : index + 1
}

export default function Conversation(props: ConversationProps) {
  if (props.sessionId === null) {
    return <p className={styles.empty}>Select a session</p>
  }
  // A new session is a new log: it opens at its end with fresh state.
  return <Log key={props.sessionId} {...props} />
}

interface HistoryEdgeProps {
  hasMore: boolean
  loadingOlder: boolean
  error: string | null
  onLoadOlder(): void
}

function HistoryEdge({ hasMore, loadingOlder, error, onLoadOlder }: HistoryEdgeProps) {
  return (
    <div className={styles.edge}>
      {hasMore ? (
        <button type="button" className={styles.older} onClick={onLoadOlder} disabled={loadingOlder}>
          {loadingOlder ? 'Loading…' : 'Load older messages'}
        </button>
      ) : (
        <p className={styles.start}>Start of the session</p>
      )}
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  )
}

function Log({
  title,
  messages,
  hasMore,
  loadingOlder,
  error = null,
  status,
  usage = null,
  followHold,
  endOfTurn,
  onLoadOlder,
}: ConversationProps) {
  const log = useRef<HTMLDivElement>(null)
  // pinned is whether the reader sits at the end. It is a ref because the
  // commit reads it, and a state would lag one render behind the scroll.
  const pinned = useRef(true)
  const shape = useRef<Shape | null>(null)
  const [away, setAway] = useState(false)
  // viewed is the child conversation the session panel opened, or null. A
  // new session remounts this log (Conversation keys it), which closes the
  // viewer with the parent it belonged to.
  const [viewed, setViewed] = useState<AgentViewerRequest | null>(null)
  const openViewer = useCallback((request: AgentViewerRequest) => setViewed(request), [])
  const closeViewer = useCallback(() => setViewed(null), [])

  // The index is rebuilt only when a result changes, so a streamed token
  // renders the message it lands in and no other.
  const results = useResults(messages)
  // One footer per assistant message that ends a turn, rebuilt only when
  // the log changes: every settled message gets the same string it had. A
  // message the view does not draw cannot carry its turn's footer, so the
  // footer moves to the last earlier assistant message that draws.
  const footers = useMemo(
    () => turnFooters(messages, (message) => !drawsNothing(message)),
    [messages],
  )
  // Only messages that draw something become rows: results belong to their
  // call, hidden text and a plain finish draw nothing, and an empty row
  // would still cost eight pixels and a message's height estimate.
  const drawn = useMemo(() => messages.filter((entry) => !drawsNothing(entry)), [messages])
  const keys = useMemo(() => drawn.map((entry) => entry.id), [drawn])
  // keysRef is the latest row keys for the range extractor, which reads the
  // focused row's key from the DOM and finds where that row is now.
  const keysRef = useRef(keys)
  keysRef.current = keys
  // Only the turn after the last user message can still be running.
  const lastUser = drawn.findLastIndex((entry) => entry.role === 'user')
  const live = isTurnActive(status)
  // The last turn's finish, by the last assistant row the log draws: a
  // canceled or failed finish draws its notice, so its row carries it.
  const lastFinish = useMemo(() => {
    const last = drawn.findLast((entry) => entry.role === 'assistant')
    return last === undefined ? null : finishOf(messageParts(last))
  }, [drawn])

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      const focused = focusedIndex(log.current, keysRef.current)
      if (focused === null || focused < 0 || focused >= range.count || indexes.includes(focused)) {
        return indexes
      }
      // Sorted and unique: the virtualizer reads rows back by position.
      const merged = [...indexes, focused]
      merged.sort((a, b) => a - b)
      return merged
    },
    // The extractor reads the ref, but a new row list must re-run it even
    // when the row count happens to stay the same.
    [keys],
  )

  const virtualizer = useVirtualizer({
    count: drawn.length + 1,
    getScrollElement: () => log.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 6,
    getItemKey: (index) => (index === 0 ? edgeKey : (keys[index - 1] ?? index)),
    rangeExtractor,
  })

  // Every commit: follow the end while pinned, or keep the old first
  // message in place after a prepend. Reading the total size first
  // rebuilds the measurements, so the start below includes every row this
  // commit measured.
  useLayoutEffect(() => {
    const element = log.current
    if (element === null) {
      return
    }
    virtualizer.getTotalSize()
    const previous = shape.current
    const added = previous === null ? 0 : prependedCount(previous.keys, keys)
    if (previous === null || pinned.current) {
      element.scrollTop = element.scrollHeight
    } else if (added > 0) {
      const start = virtualizer.measurementsCache[added + 1]?.start
      if (start !== undefined) {
        element.scrollTop = anchoredScrollTop(previous.scrollTop, previous.firstStart, start)
      }
    }
    shape.current = {
      keys,
      scrollTop: element.scrollTop,
      firstStart: virtualizer.measurementsCache[1]?.start ?? 0,
    }
  })

  // A reader expansion unpins the log before its content grows, so the
  // observer and the layout effect leave the view where the reader is.
  // A short log, or a growth that still fits the view, is at its end all
  // the same: a settled frame re-pins it, so the button does not strand
  // the reader away from the live edge. The click-time height is only the
  // starting point and counts as no vote: two frames after the click must
  // agree before the end is trusted, because a row can mount a frame
  // before its body lays out. A half-grown frame reads as the end of a log
  // about to grow past it, and re-pinning there would follow the very row
  // the reader opened.
  useEffect(() => {
    if (followHold === undefined) {
      return
    }
    let frame: number | undefined
    const unsubscribe = followHold.subscribe(() => {
      pinned.current = false
      setAway(true)
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
      }
      let height = log.current?.scrollHeight
      let still = 0
      const check = () => {
        frame = undefined
        const element = log.current
        if (element === null || !isAtEnd(element)) {
          return
        }
        const next = element.scrollHeight
        if (next === height) {
          still += 1
        } else {
          height = next
          still = 0
        }
        if (still < 2) {
          frame = requestAnimationFrame(check)
          return
        }
        pinned.current = true
        setAway(false)
        element.scrollTop = element.scrollHeight
      }
      frame = requestAnimationFrame(check)
    })
    return () => {
      unsubscribe()
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
      }
    }
  }, [followHold])

  const marks = useMemo(() => turnMarks(drawn), [drawn])
  // The rail needs a gutter of its own, so the rows make room for it
  // whenever it draws.
  const railed = marks.length >= 2
  const [activeTurn, setActiveTurn] = useState<number | null>(null)
  // jumped is the turn the reader picked on the rail. A jump the browser
  // caps at the end cannot move the view, so the picked mark stays current
  // until the reader scrolls somewhere else.
  const jumped = useRef<number | null>(null)
  const jumpTop = useRef<number | null>(null)
  // activeFor answers the turn whose row starts at or above the top of the
  // view. Row 0 is the history edge, so a mark's row is one further down.
  const activeFor = useCallback(
    (scrollTop: number) => {
      if (jumped.current !== null) {
        return jumped.current
      }
      let current: number | null = null
      for (const mark of marks) {
        const start = virtualizer.measurementsCache[mark.row + 1]?.start
        if (start === undefined || start > scrollTop + 1) {
          break
        }
        current = mark.turn
      }
      return current
    },
    [marks, virtualizer],
  )

  const jumpToTurn = useCallback(
    (mark: TurnMark) => {
      const element = log.current
      const start = virtualizer.measurementsCache[mark.row + 1]?.start
      if (element === null || start === undefined) {
        return
      }
      jumped.current = mark.turn
      element.scrollTop = start
      // The browser may cap the jump at the end; comparing against what it
      // actually applied tells the jump's own scroll from the reader's.
      jumpTop.current = element.scrollTop
      // A jump that cannot leave the end leaves the view pinned there, so
      // no Back to bottom appears for a move that did not happen.
      const atEnd = isAtEnd(element)
      pinned.current = atEnd
      setAway(!atEnd)
      setActiveTurn(mark.turn)
    },
    [virtualizer],
  )

  // reveal brings a call into view for the session panel. The row is
  // virtualized, so the focus waits for the frame that mounts its header.
  const environment = useContext(ToolEnvironmentContext)
  // What a reveal that gives up says, and where the keyboard goes. The
  // panel's own toasts are the app's, and a conversation rendered without
  // one still has the context's.
  const panel = useSessionPanel()
  const contextToasts = useToasts()
  const drawnRef = useRef(drawn)
  drawnRef.current = drawn
  const [revealing, setRevealing] = useState<{ callId: string; count: number } | null>(null)
  const reveal = useMemo<ConversationReveal>(
    () => ({
      reveal: (messageId, callId) => {
        const index = drawnRef.current.findIndex((entry) => entry.id === messageId)
        if (index < 0) {
          return false
        }
        if (!environment.expanded.has(callId)) {
          environment.toggle(callId)
        }
        pinned.current = false
        setAway(true)
        virtualizer.scrollToIndex(index + 1, { align: 'start' })
        setRevealing((previous) => ({ callId, count: (previous?.count ?? 0) + 1 }))
        return true
      },
    }),
    [environment, virtualizer],
  )
  useEffect(() => {
    if (revealing === null) {
      return
    }
    let frames = 0
    let frame = 0
    const focusHeader = () => {
      const call = [...(log.current?.querySelectorAll<HTMLElement>('[data-call-id]') ?? [])].find(
        (node) => node.dataset.callId === revealing.callId,
      )
      const header = call?.querySelector<HTMLElement>(':scope > button')
      if (header !== undefined && header !== null) {
        header.focus()
        return
      }
      frames += 1
      if (frames < 10) {
        frame = requestAnimationFrame(focusHeader)
        return
      }
      // The row never mounted, so the keys would fall to the body: the
      // keyboard goes back to the log, and the person is told why.
      land(log.current)
      const toasts = panel?.toasts ?? contextToasts
      toasts.push('info', callNotOnScreen)
    }
    frame = requestAnimationFrame(focusHeader)
    return () => cancelAnimationFrame(frame)
  }, [revealing])

  const trackScroll = useCallback(() => {
    const element = log.current
    if (element === null) {
      return
    }
    const atEnd = isAtEnd(element)
    // A scroll that leaves the jumped position is the reader's; the jump's
    // own scroll event lands on the top it set and keeps its mark.
    if (jumped.current !== null && element.scrollTop !== jumpTop.current) {
      jumped.current = null
    }
    pinned.current = atEnd
    setAway(!atEnd)
    setActiveTurn(activeFor(element.scrollTop))
    if (shape.current !== null) {
      shape.current.scrollTop = element.scrollTop
    }
  }, [activeFor])

  // A streamed delta lands in a row's own memoised view, which does not
  // re-render this component: the layout effect above cannot see the row
  // grow. The observer reads the mutation before the browser paints, so a
  // pinned log follows a child-only tick too. A reader who scrolled up
  // leaves pinned false and the view alone.
  useEffect(() => {
    const element = log.current
    if (element === null) {
      return
    }
    const observer = new MutationObserver(() => {
      if (pinned.current) {
        element.scrollTop = element.scrollHeight
      }
    })
    observer.observe(element, { characterData: true, childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  const jumpToEnd = useCallback(() => {
    const element = log.current
    if (element === null) {
      return
    }
    // The button goes away once the view is back at the end; take the
    // focus first, so it lands on the log instead of the body.
    element.focus({ preventScroll: true })
    jumped.current = null
    jumpTop.current = null
    pinned.current = true
    setAway(false)
    element.scrollTop = element.scrollHeight
  }, [])

  return (
    <ConversationRevealContext.Provider value={reveal}>
      <section className={styles.conversation} aria-label="Conversation">
        <header className={styles.header}>
          <h1 className={styles.title}>{title === '' ? untitled : title}</h1>
          <div className={styles.headerEnd}>
            {usage !== null ? <UsageSummary usage={usage} /> : null}
            <SessionPanelToggle />
            <RightToggle />
          </div>
        </header>
        <div className={styles.body}>
          <TurnRail marks={marks} active={activeTurn} onJump={jumpToTurn} />
          <div
            ref={log}
            className={styles.log}
            data-testid="conversation-log"
            role="log"
            aria-label="Conversation log"
            // The log is a reading surface: announcing every streamed delta
            // would talk over the reader instead of saying something new.
            aria-live="off"
            // Programmatically focusable, so Back to bottom can hand it the
            // focus before the button disappears.
            tabIndex={-1}
            onScroll={trackScroll}
          >
            {/* The spacer's height and each row's offset are geometry the
                virtualizer computes; React writes them through the CSSOM. */}
            <div className={styles.spacer} style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const message = item.index === 0 ? undefined : drawn[item.index - 1]
                return (
                  <div
                    key={item.key}
                    ref={virtualizer.measureElement}
                    data-index={item.index}
                    data-key={item.key}
                    className={clsx(styles.row, railed && styles.rowPadded)}
                    style={{ transform: `translateY(${item.start}px)` }}
                  >
                    {message === undefined ? (
                      <HistoryEdge
                        hasMore={hasMore}
                        loadingOlder={loadingOlder}
                        error={error}
                        onLoadOlder={onLoadOlder}
                      />
                    ) : (
                      <MessageView
                        message={message}
                        results={results}
                        turnActive={live && item.index - 1 > lastUser}
                        footer={footers.get(message.id) ?? null}
                      />
                    )}
                  </div>
                )
              })}
            </div>
            {endOfTurn !== undefined ? (
              <EndOfTurn
                error={endOfTurn.error}
                // A queued session has a turn waiting, so it is not idle: its
                // retry would race the turn about to start. The same gate
                // hides the error row's Retry while a turn is in flight.
                retryReason={retryReason(lastFinish, live || status === 'queued')}
                onRetry={live || status === 'queued' ? null : endOfTurn.onRetry}
                onDismiss={endOfTurn.onDismissError}
              />
            ) : null}
          </div>
          {away ? (
            <button type="button" className={styles.toEnd} onClick={jumpToEnd}>
              Back to bottom
            </button>
          ) : null}
          <AgentViewerContext.Provider value={openViewer}>
            <SessionPanelHost />
            <AgentViewer request={viewed} onClose={closeViewer} />
          </AgentViewerContext.Provider>
        </div>
        <ReplyStatus status={status} finish={lastFinish} />
      </section>
    </ConversationRevealContext.Provider>
  )
}
