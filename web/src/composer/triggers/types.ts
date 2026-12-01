import type { CommandInfo, McpPromptInfo } from '../api'
import type { DraftPart } from '../draft'

export type TriggerChar = '/' | '@'

// TriggerHit is a live trigger at the caret: the trigger character at
// start, the query after it up to the caret at end, in projection offsets.
export interface TriggerHit {
  trigger: TriggerChar
  query: string
  start: number
  end: number
}

// ActionId names the Crush actions of the / menu.
export type ActionId = 'compact' | 'export' | 'goal' | 'loop' | 'note' | 'ask'

// SystemCommandId names the TUI palette commands the / menu's System group
// offers, with the TUI's own ids (internal/ui/dialog/commands.go).
export type SystemCommandId =
  | 'new_session'
  | 'stop_web'
  | 'switch_session'
  | 'view_agents'
  | 'switch_model'
  | 'reload_config'
  | 'reload_skills'
  | 'toggle_agent_teams'
  | 'toggle_thinking'
  | 'select_reasoning_effort'
  | 'toggle_sidebar'
  | 'file_picker'
  | 'toggle_docker_mcp'
  | 'toggle_mcps'
  | 'toggle_skills'
  | 'toggle_pills'
  | 'remote_control'
  | 'toggle_yolo'
  | 'toggle_sysadmin'
  | 'toggle_help'
  | 'init'
  | 'switch_theme'
  | 'channels'

// ComposerPick is what a menu item does when picked.
export type ComposerPick =
  | { kind: 'command'; command: CommandInfo }
  | { kind: 'mcp'; prompt: McpPromptInfo }
  | { kind: 'skill'; name: string }
  | { kind: 'action'; action: ActionId }
  | { kind: 'system'; command: SystemCommandId }
  | { kind: 'mention'; path: string }

export interface MenuItem {
  id: string
  label: string
  detail: string
  pick: ComposerPick
}

// TriggerSource is one group of a menu: what it is called, which trigger
// opens it, and how it answers a query.
export interface TriggerSource {
  name: string
  title: string
  trigger: TriggerChar
  fetch(query: string, signal: AbortSignal): Promise<MenuItem[]>
}

// PickEditor is what a pick handler may do to the draft: swap the typed
// trigger for a chip, or remove it. It answers false when the span the menu
// saw is gone, so a pick that ran after an edit leaves the draft alone.
export interface PickEditor {
  replace(part: DraftPart | null): boolean
  // token is the typed trigger the pick saw: the trigger character and the
  // query at the caret, e.g. "/compact". A pick that settles after a
  // session switch uses it to find the same trigger in the stored draft of
  // the session it came from.
  token(): string
}

// optionId names one menu option, for the textbox's
// aria-activedescendant. It lives here, not in the lazy menu chunk, so the
// composer can name the option without loading the menu.
export function optionId(menuId: string, source: string, index: number): string {
  return `${menuId}-${source}-${index}`
}
