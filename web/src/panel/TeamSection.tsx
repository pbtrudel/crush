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
import { landInPanel } from './control'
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
import { useTwoPress } from './twoPress'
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
    () => ({ tasks: tasksFor(team, panel.sessionId), members: teammatesFor(team, panel.sessionId) }),
    [panel.sessionId, team],
  )
}

function TeamProgress(props: PanelSectionProps) {
  const progress = teamProgress(useBoard(props).tasks)
  return progress === '' ? null : <span>{progress}</span>
}

function TeamBody(props: PanelSectionProps) {
  const { headingId } = props
  const { tasks, members } = useBoard(props)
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
              <MemberRow key={member.id} member={member} {...props} />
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
  headingId,
  expanded,
  onToggle,
}: {
  task: TeamTask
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
          {task.blocked_by.length > 0 ? <p>Blocked by {task.blocked_by.join(', ')}</p> : null}
        </div>
      ) : null}
    </li>
  )
}

const memberDots: Record<string, string> = { running: 'running', failed: 'error', provisioning: 'warning' }

function MemberRow({ member, panel, headingId }: PanelSectionProps & { member: TeamMember }) {
  const node = useRef<HTMLLIElement>(null)
  useGone(headingId, node)
  const [composing, setComposing] = useState(false)
  // focusMessage is a counter the effect consumes once: the button takes
  // the focus back after the form that held it goes.
  const [focusMessage, setFocusMessage] = useState(0)
  const messageButton = useRef<HTMLButtonElement>(null)
  const interrupt = useTwoPress()
  const interruptButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focusMessage > 0) {
      land(messageButton.current)
    }
  }, [focusMessage])
  // The armed button changes its name: the focus stays on it.
  useEffect(() => {
    if (interrupt.state === 'armed') {
      interruptButton.current?.focus()
    }
  }, [interrupt.state])
  const close = () => {
    setComposing(false)
    setFocusMessage((count) => count + 1)
  }
  const detail = member.role_name !== '' ? member.role_name : member.description
  const armed = interrupt.state === 'armed'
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
        <button
          ref={interruptButton}
          type="button"
          className={styles.action}
          aria-label={armed ? `Confirm interrupting ${member.name}` : `Interrupt ${member.name}`}
          aria-disabled={interrupt.state === 'pending' ? true : undefined}
          onClick={() =>
            interrupt.press(async () => {
              try {
                await panel.api.interruptTeammate(panel.sessionId, member.name)
                panel.toasts.push('info', `Interrupted ${member.name}.`)
              } catch (cause) {
                if (!isAbort(cause)) {
                  panel.toasts.push('error', errorText(cause))
                }
              }
            })
          }
        >
          {armed ? 'Confirm' : 'Interrupt'}
        </button>
      </div>
      {composing ? <MessageForm member={member} panel={panel} onDone={close} /> : null}
    </li>
  )
}

interface MessageFormProps {
  member: TeamMember
  panel: PanelSectionProps['panel']
  onDone(): void
}

function MessageForm({ member, panel, onDone }: MessageFormProps) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const hintId = useId()
  const over = messageBytes(text) > maxTeamMessageBytes
  const blocked = sending || over || text.trim() === ''
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (blocked) {
      return
    }
    setSending(true)
    panel.api
      .messageTeammate(panel.sessionId, member.name, text)
      .then(() => {
        panel.toasts.push('info', `Sent to ${member.name}.`)
        onDone()
      })
      .catch((cause: unknown) => {
        if (!isAbort(cause)) {
          panel.toasts.push('error', errorText(cause))
        }
        setSending(false)
      })
  }
  // Escape ends the field, not the panel: the key is taken here, so the
  // overlay's own listener sees it handled (Ruling R8).
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Escape' || event.repeat || isComposingKey(event.nativeEvent)) {
      return
    }
    event.preventDefault()
    onDone()
  }
  return (
    <form className={styles.form} onSubmit={submit}>
      <textarea
        className={styles.field}
        aria-label={`Message to ${member.name}`}
        aria-describedby={over ? hintId : undefined}
        value={text}
        autoFocus
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className={styles.formRow}>
        {over ? (
          <p id={hintId} className={styles.hint}>
            The message is over 64 KiB.
          </p>
        ) : null}
        <button type="button" className={styles.action} onClick={onDone}>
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
