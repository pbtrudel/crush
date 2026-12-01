import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'

import type { TeamMember, TeamTask } from '../api/wire'
import { errorText } from '../app/toasts'
import Working from '../chat/Working'
import { isComposingKey } from '../composer/editor/keymap'
import { useAgentViewer } from '../conversation/agentViewer'
import { land, useFocusLeave } from '../interactions/focus'
import { useStore } from '../store/store'
import { landInPanel, useGone, type SessionPanelServices } from './control'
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
  teammateStatusText,
  type TaskState,
} from './team'
import { useTwoPress, type TwoPress, type TwoPressState } from './twoPress'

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
// did. A refusal is the gateway's own sentence, in a toast; the ask is never
// aborted by the UI, so the toast lands even after the row or the panel has
// gone (Ruling R20).
async function interruptMember(panel: SessionPanelServices, name: string): Promise<boolean> {
  try {
    await panel.api.interruptTeammate(panel.sessionId, name)
    panel.toasts.push('info', `Interrupted ${name}.`)
    return true
  } catch (cause) {
    panel.toasts.push('error', errorText(cause))
    return false
  }
}

interface StopButtonProps {
  member: TeamMember
  panel: SessionPanelServices
  // interrupt is the section's one arm (Ruling R19).
  interrupt: TwoPress
  // onGone puts the keyboard back in the row when the stop goes with it.
  onGone(): void
}

// StopButton is one teammate's stop. The armed press keeps the focus on the
// button it renamed, and a button that goes with the run hands the keyboard
// on only when it held it as it went (Rulings R6b, R21).
function StopButton({ member, panel, interrupt, onGone }: StopButtonProps) {
  const node = useRef<HTMLButtonElement>(null)
  const state = interrupt.stateOf(member.name)
  useFocusLeave(node, (held) => {
    if (held) {
      queueMicrotask(onGone)
    }
  })
  useEffect(() => {
    if (state === 'armed') {
      node.current?.focus()
    }
  }, [state])
  return (
    <button
      ref={node}
      type="button"
      className={styles.action}
      aria-label={stopName(member.name, state)}
      aria-disabled={state === 'pending' ? true : undefined}
      onClick={() => interrupt.press(member.name, () => interruptMember(panel, member.name))}
    >
      {stopLabel(state)}
    </button>
  )
}

interface MemberRowProps extends PanelSectionProps {
  member: TeamMember
  // interrupt is the section's one arm (Ruling R19).
  interrupt: TwoPress
}

function MemberRow({ member, panel, headingId, interrupt }: MemberRowProps) {
  const node = useRef<HTMLLIElement>(null)
  useGone(headingId, node)
  const openViewer = useAgentViewer()
  const [composing, setComposing] = useState(false)
  // focusMessage is a counter the effect consumes once: the button takes
  // the focus back after the form that held it goes.
  const [focusMessage, setFocusMessage] = useState(0)
  const messageButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focusMessage > 0) {
      land(messageButton.current)
    }
  }, [focusMessage])
  const running = member.status === 'running'
  // close takes the form's word for it: only a form that still held the
  // keyboard hands it back here (Ruling R21).
  const close = (handBack: boolean) => {
    setComposing(false)
    if (handBack) {
      setFocusMessage((count) => count + 1)
    }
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
          {/* The spinner is ten characters wide and the glyph cell fits only
              a dot, so a working teammate spins on its detail line, the way
              the subagents panel shows a running subagent. */}
          {running ? (
            <span className={styles.memberDetail}>
              <Working label={detail} />
            </span>
          ) : detail === '' ? null : (
            <span className={styles.memberDetail}>{detail}</span>
          )}
        </span>
        {member.session_id === '' || openViewer === null ? null : (
          <button
            type="button"
            className={styles.action}
            aria-label={`View ${member.name}`}
            onClick={() =>
              openViewer.open({
                sessionId: member.session_id,
                name: member.name,
                status: teammateStatusText(member.status),
                model: member.model,
              })
            }
          >
            View
          </button>
        )}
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
          <StopButton
            member={member}
            panel={panel}
            interrupt={interrupt}
            onGone={() => {
              // The form hides the message button, so the row's own hand-back
              // has nowhere to land: the section's heading takes the keyboard
              // (Ruling R6b).
              if (messageButton.current === null) {
                landInPanel(headingId)
              } else {
                land(messageButton.current)
              }
            }}
          />
        ) : null}
      </div>
      {composing ? <MessageForm member={member} panel={panel} onDone={close} /> : null}
    </li>
  )
}

interface MessageFormProps {
  member: TeamMember
  panel: PanelSectionProps['panel']
  // onDone closes the form, and hands the keyboard back only when handBack
  // says the form still had it (Ruling R21).
  onDone(handBack: boolean): void
}

function MessageForm({ member, panel, onDone }: MessageFormProps) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const hintId = useId()
  const form = useRef<HTMLFormElement>(null)
  // open turns false when the form goes. The send is not aborted -- it is
  // under way, and the toast that follows outlives the panel (Ruling R20) --
  // but a form that is gone sets no state and moves no keyboard.
  const open = useRef(true)
  useEffect(
    () => () => {
      open.current = false
    },
    [],
  )
  // holdsFocus is the form's claim on the keyboard as it closes: the
  // control that started this still has it, or nothing does. Anything else
  // is where the person went, and stays (Ruling R21).
  const holdsFocus = () => {
    const active = document.activeElement
    return form.current?.contains(active) === true || active === null || active === document.body
  }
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
        if (open.current) {
          onDone(holdsFocus())
        }
      })
      .catch((cause: unknown) => {
        panel.toasts.push('error', errorText(cause))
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
      onDone(holdsFocus())
    }
  }
  const cancel = () => {
    if (!sending) {
      onDone(holdsFocus())
    }
  }
  return (
    <form ref={form} className={styles.form} onSubmit={submit} onKeyDown={onKeyDown}>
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
