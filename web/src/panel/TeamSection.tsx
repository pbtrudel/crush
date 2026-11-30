import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react'

import type { TeamMember, TeamTask } from '../api/wire'
import { errorText } from '../app/toasts'
import { isComposingKey } from '../composer/editor/keymap'
import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { landInPanel, type SessionPanelServices } from './control'
import Fold, { foldLimit, foldable } from './Fold'
import type { PanelSectionDef, PanelSectionProps } from './sections'
import panelStyles from './SessionPanel.module.css'
import styles from './TeamBoard.module.css'
import {
  maxTeamMessageBytes,
  messageBytes,
  taskState,
  tasksFor,
  taskStatusText,
  teammatesFor,
  teamProgress,
  type TaskState,
} from './team'
import { useTwoPress, type TwoPress, type TwoPressState } from './twoPress'
import { isAbort } from './useJobs'

const dotStates: Record<TaskState, string> = {
  in_progress: 'running',
  in_review: 'running',
  pending: 'idle',
  blocked: 'warning',
  completed: 'done',
}

function useBoard({ panel }: PanelSectionProps) {
  const team = useStore(panel.store, (state) => state.team)
  return useMemo(
    () => ({
      tasks: tasksFor(team, panel.sessionId),
      members: teammatesFor(team, panel.sessionId),
      // A blocker names a task by id; the board shows its subject. Every
      // task counts, the one on another session's board too.
      subjects: new Map(team.tasks.map((task) => [task.id, task.subject])),
    }),
    [panel.sessionId, team],
  )
}

// stopsOf is the set of teammates with a run to interrupt: the two-press
// arm belongs to one of them at a time, and a teammate that stops running is
// disarmed (Ruling R19).
function stopsOf(members: readonly TeamMember[]): Set<string> {
  return new Set(members.filter((member) => member.status === 'running').map((member) => member.name))
}

function TeamProgress(props: PanelSectionProps) {
  const progress = teamProgress(useBoard(props).tasks)
  return progress === '' ? null : <span>{progress}</span>
}

function TeamBody(props: PanelSectionProps) {
  const { headingId } = props
  const { tasks, members, subjects } = useBoard(props)
  const interrupt = useTwoPress(useMemo(() => stopsOf(members), [members]))
  const [expanded, setExpanded] = useState<string | null>(null)
  const [unfolded, setUnfolded] = useState(false)
  // The roster draws no section for a session with neither tasks nor
  // teammates (isEmpty below).
  const folds = foldable(tasks.length)
  const shown = folds && !unfolded ? tasks.slice(0, foldLimit) : tasks
  return (
    <div className={styles.board} data-team-panel="">
      {tasks.length > 0 ? (
        <ul className={styles.tasks}>
          {shown.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              subjects={subjects}
              headingId={headingId}
              expanded={expanded === task.id}
              onToggle={() => setExpanded((current) => (current === task.id ? null : task.id))}
            />
          ))}
        </ul>
      ) : (
        <p className={panelStyles.note}>No shared tasks yet.</p>
      )}
      {folds ? (
        <Fold
          headingId={headingId}
          expanded={unfolded}
          hidden={tasks.length - foldLimit}
          onToggle={() => setUnfolded((value) => !value)}
        />
      ) : null}
      {members.length > 0 ? (
        <>
          <h3 className={styles.subhead}>Teammates</h3>
          <ul className={styles.members}>
            {members.map((member) => (
              <MemberRow key={member.id} member={member} interrupt={interrupt} {...props} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

// useGone hands the keyboard to the section's heading when a row goes with
// the focus inside it: a task can leave the board, and a row folded away
// takes its focus with it (Rulings R6b, M27).
function useGone(headingId: string, node: RefObject<HTMLElement | null>) {
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(() => landInPanel(headingId))
    }
  })
}

function TaskRow({
  task,
  subjects,
  headingId,
  expanded,
  onToggle,
}: {
  task: TeamTask
  subjects: ReadonlyMap<string, string>
  headingId: string
  expanded: boolean
  onToggle(): void
}) {
  const node = useRef<HTMLLIElement>(null)
  useGone(headingId, node)
  const detailsId = useId()
  const state = taskState(task)
  const status = taskStatusText[state]
  return (
    <li ref={node} className={styles.task} data-expanded={expanded}>
      <button
        type="button"
        className={styles.taskRow}
        aria-expanded={expanded}
        aria-controls={detailsId}
        aria-label={`${task.subject}, ${status}`}
        onClick={onToggle}
      >
        <span className={styles.glyph} aria-hidden="true">
          <span className={panelStyles.dot} data-state={dotStates[state]} />
        </span>
        <span className={styles.subject}>{task.subject}</span>
        <span className={styles.chevron} aria-hidden="true">
          ▾
        </span>
      </button>
      {expanded ? (
        <div id={detailsId} className={styles.details}>
          {task.description === '' ? null : <p>{task.description}</p>}
          <p>Owner: {task.owner_name === '' ? (task.owner_id === '' ? 'nobody yet' : task.owner_id) : task.owner_name}</p>
          {task.blocked_by.length > 0 ? (
            <p>Blocked by {task.blocked_by.map((id) => subjects.get(id) ?? id).join(', ')}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

const memberDots: Record<string, string> = { running: 'running', failed: 'error', provisioning: 'warning' }

// stopLabel and stopName are the stop button's two readers in each phase.
function stopLabel(state: TwoPressState): string {
  return state === 'armed' ? 'Confirm' : state === 'failed' ? 'Failed' : 'Interrupt'
}

function stopName(name: string, state: TwoPressState): string {
  switch (state) {
    case 'armed':
      return `Confirm interrupting ${name}`
    case 'failed':
      return `Interrupt ${name} failed`
    default:
      return `Interrupt ${name}`
  }
}

// interruptMember asks the gateway to stop a teammate and answers whether it
// did: a refusal is the gateway's own sentence, and an ask the caller
// aborted says nothing, so neither is taken for a stop.
async function interruptMember(panel: SessionPanelServices, name: string, signal: AbortSignal): Promise<boolean> {
  try {
    await panel.api.interruptTeammate(panel.sessionId, name, signal)
    panel.toasts.push('info', `Interrupted ${name}.`)
    return true
  } catch (cause) {
    if (!isAbort(cause)) {
      panel.toasts.push('error', errorText(cause))
    }
    return false
  }
}

interface MemberRowProps extends PanelSectionProps {
  member: TeamMember
  // interrupt is the section's one arm (Ruling R19).
  interrupt: TwoPress
}

function MemberRow({ member, panel, headingId, interrupt }: MemberRowProps) {
  const node = useRef<HTMLLIElement>(null)
  useGone(headingId, node)
  const [composing, setComposing] = useState(false)
  // focusMessage is a counter the effect consumes once: the button takes
  // the focus back after the form that held it goes.
  const [focusMessage, setFocusMessage] = useState(0)
  const messageButton = useRef<HTMLButtonElement>(null)
  const interruptButton = useRef<HTMLButtonElement>(null)
  // The row's own requests go when it goes: a form or a stop nobody is
  // looking at any more must not resolve into a toast.
  const [requests] = useState(() => new AbortController())
  useEffect(() => () => requests.abort(), [requests])
  useEffect(() => {
    if (focusMessage > 0) {
      land(messageButton.current)
    }
  }, [focusMessage])
  const state = interrupt.stateOf(member.name)
  const running = member.status === 'running'
  // The armed button changes its name, so the focus stays on it; and a stop
  // button that goes with the run hands the keyboard to the message button
  // beside it rather than to the page.
  const armedHere = useRef(false)
  useEffect(() => {
    if (state === 'armed') {
      armedHere.current = true
      interruptButton.current?.focus()
      return
    }
    if (state !== 'idle') {
      return
    }
    if (armedHere.current && !running) {
      land(messageButton.current)
    }
    armedHere.current = false
  }, [running, state])
  const close = () => {
    setComposing(false)
    setFocusMessage((count) => count + 1)
  }
  const detail = member.role_name !== '' ? member.role_name : member.description
  return (
    <li ref={node}>
      <div className={styles.member}>
        <span className={styles.glyph} aria-hidden="true">
          <span className={panelStyles.dot} data-state={memberDots[member.status] ?? 'idle'} />
        </span>
        <span className={styles.memberText}>
          <span className={styles.memberName}>{member.name}</span>
          {detail === '' ? null : <span className={styles.memberDetail}>{detail}</span>}
        </span>
        {composing ? null : (
          <button
            ref={messageButton}
            type="button"
            className={styles.action}
            aria-label={`Message ${member.name}`}
            onClick={() => setComposing(true)}
          >
            Message
          </button>
        )}
        {running ? (
          <button
            ref={interruptButton}
            type="button"
            className={styles.action}
            aria-label={stopName(member.name, state)}
            aria-disabled={state === 'pending' ? true : undefined}
            onClick={() =>
              interrupt.press(member.name, () => interruptMember(panel, member.name, requests.signal))
            }
          >
            {stopLabel(state)}
          </button>
        ) : null}
      </div>
      {composing ? <MessageForm member={member} panel={panel} onDone={close} requests={requests} /> : null}
    </li>
  )
}

interface MessageFormProps {
  member: TeamMember
  panel: PanelSectionProps['panel']
  // requests is the row's signal: the form's asks ride it, so a form that
  // goes takes them with it.
  requests: AbortController
  onDone(): void
}

function MessageForm({ member, panel, requests, onDone }: MessageFormProps) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const hintId = useId()
  // open turns false when the form goes: a send that lands afterwards says
  // what it did, and moves nothing.
  const open = useRef(true)
  useEffect(
    () => () => {
      open.current = false
    },
    [],
  )
  const over = messageBytes(text) > maxTeamMessageBytes
  const blocked = sending || over || text.trim() === ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked) {
      return
    }
    setSending(true)
    panel.api
      .messageTeammate(panel.sessionId, member.name, text, requests.signal)
      .then(() => {
        panel.toasts.push('info', `Sent to ${member.name}.`)
        if (open.current) {
          onDone()
        }
      })
      .catch((cause: unknown) => {
        if (!isAbort(cause)) {
          panel.toasts.push('error', errorText(cause))
        }
        if (open.current) {
          setSending(false)
        }
      })
  }
  // Escape ends the field, not the panel: the key is taken here, so the
  // overlay's own listener sees it handled (Ruling R8). A send in flight
  // keeps the form -- closing it now would leave the send to take the
  // keyboard back from wherever the person went -- and the key is taken all
  // the same, so the overlay stays too.
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Escape' || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    event.preventDefault()
    if (!sending) {
      onDone()
    }
  }
  const cancel = () => {
    if (!sending) {
      onDone()
    }
  }
  return (
    <form className={styles.form} onSubmit={submit} onKeyDown={onKeyDown}>
      <textarea
        className={styles.field}
        aria-label={`Message to ${member.name}`}
        aria-describedby={over ? hintId : undefined}
        value={text}
        autoFocus
        onChange={(event) => setText(event.target.value)}
      />
      <div className={styles.formRow}>
        {over ? (
          <p id={hintId} className={styles.hint}>
            The message is over 64 KiB.
          </p>
        ) : null}
        <button
          type="button"
          className={styles.action}
          aria-disabled={sending ? true : undefined}
          onClick={cancel}
        >
          Cancel
        </button>
        <button type="submit" className={styles.action} aria-disabled={blocked ? true : undefined}>
          Send
        </button>
      </div>
    </form>
  )
}

export const teamSection: PanelSectionDef = {
  id: 'team',
  title: 'Shared tasks',
  Body: TeamBody,
  Progress: TeamProgress,
  isEmpty: (state, sessionId) =>
    tasksFor(state.team, sessionId).length === 0 && teammatesFor(state.team, sessionId).length === 0,
}
