export type ShortcutGroup = 'app' | 'composer' | 'menus' | 'cards' | 'panels'

// ShortcutEntry is one row of the reference: what the keys do, and each
// chord that does it. 'Mod' is Ctrl, or Cmd on macOS.
export interface ShortcutEntry {
  id: string
  group: ShortcutGroup
  label: string
  // macLabel replaces label on macOS when the two platforms word a row
  // differently: the word-move chord's Ctrl note is desktop only.
  macLabel?: string
  keys: string[][]
}

// entryLabel answers the words a row shows on this platform.
export function entryLabel(entry: ShortcutEntry, mac: boolean): string {
  return mac && entry.macLabel !== undefined ? entry.macLabel : entry.label
}

export const groupTitles: Record<ShortcutGroup, string> = {
  app: 'Anywhere',
  composer: 'Composer',
  menus: 'The / and @ menus',
  cards: 'Approval and question cards',
  panels: 'Sidebar and side panel',
}

// shortcutCatalog names the keys the tab binds, in the order the reference
// shows them. Every row is checked against its handler: the reference's own
// chord (shortcuts/ShortcutsHost), the dialogs, menus and the drawer
// (interactions/Modal, composer/triggers/menuKeys, composer/ModelPicker,
// composer/ReasoningPicker, composer/ArgsForm, composer/PlanHandoff,
// layout/AppFrame), the composer's
// keymap, recall and triggers (composer/editor, composer/triggers/detect,
// composer/draft), the cards (interactions), and the panel's tree, tabs, image
// preview, divider and session rename (right/, layout/AppFrame,
// sidebar/SessionRow). A key no handler reads is not in here.
export const shortcutCatalog: readonly ShortcutEntry[] = [
  {
    id: 'shortcuts.open',
    group: 'app',
    label: 'Show the keyboard shortcuts',
    keys: [['Mod', '/']],
  },
  {
    id: 'app.escape',
    group: 'app',
    label: 'Close a dialog, a menu, the drawer or the side panel',
    keys: [['Esc']],
  },
  {
    id: 'composer.send',
    group: 'composer',
    label: 'Send the message, or run a ! command',
    keys: [['Enter']],
  },
  { id: 'composer.newline', group: 'composer', label: 'New line', keys: [['Shift', 'Enter']] },
  {
    id: 'composer.older',
    group: 'composer',
    label: 'Recall an earlier prompt, at the start of the draft',
    keys: [['↑']],
  },
  {
    id: 'composer.newer',
    group: 'composer',
    label: 'Recall a later prompt, at the end of the draft',
    keys: [['↓']],
  },
  {
    id: 'composer.commands',
    group: 'composer',
    label: 'Open the command menu, at the start of the draft',
    keys: [['/']],
  },
  { id: 'composer.mention', group: 'composer', label: 'Mention a file', keys: [['@']] },
  {
    id: 'composer.shell',
    group: 'composer',
    label: 'Run a shell command, at the start of the draft',
    keys: [['!']],
  },
  {
    id: 'composer.word',
    group: 'composer',
    label: 'Move a word at a time, over a chip (Ctrl+arrow too)',
    macLabel: 'Move a word at a time, over a chip',
    keys: [
      ['Alt', '←'],
      ['Alt', '→'],
    ],
  },
  {
    id: 'picker.move',
    group: 'composer',
    label: 'Move through the model list without choosing',
    keys: [['↑'], ['↓'], ['←'], ['→']],
  },
  {
    id: 'picker.choose',
    group: 'composer',
    label: 'Choose the model',
    keys: [['Enter'], ['Space']],
  },
  {
    id: 'reasoning.move',
    group: 'composer',
    label: 'Move through the reasoning menu without choosing',
    keys: [['↑'], ['↓'], ['←'], ['→']],
  },
  {
    id: 'reasoning.choose',
    group: 'composer',
    label: 'Choose the reasoning setting',
    keys: [['Enter'], ['Space']],
  },
  {
    id: 'picker.filter',
    group: 'composer',
    label: 'Filter the model list by typing, and choose its first match',
    keys: [['Enter']],
  },
  {
    id: 'menu.move',
    group: 'menus',
    label: 'Move through the menu',
    keys: [['↑'], ['↓']],
  },
  {
    id: 'menu.pick',
    group: 'menus',
    label: 'Pick the highlighted row',
    keys: [['Enter'], ['Tab']],
  },
  { id: 'menu.close', group: 'menus', label: 'Close the menu', keys: [['Esc']] },
  {
    id: 'card.allow',
    group: 'cards',
    label: 'Allow a request or send the answers (a flagged request denies)',
    keys: [['Enter']],
  },
  {
    id: 'card.deny',
    group: 'cards',
    label: 'Deny a request, or cancel the questions',
    keys: [['Esc']],
  },
  {
    id: 'pane.move',
    group: 'panels',
    label: 'Move through the side panel tabs',
    keys: [['←'], ['→'], ['Home'], ['End']],
  },
  {
    id: 'pane.close',
    group: 'panels',
    label: 'Close the side panel tab',
    keys: [['Delete'], ['Backspace']],
  },
  {
    id: 'tree.move',
    group: 'panels',
    label: 'Move through the file tree',
    keys: [['↑'], ['↓'], ['Home'], ['End']],
  },
  {
    id: 'tree.fold',
    group: 'panels',
    label: 'Open or close a folder',
    keys: [['→'], ['←']],
  },
  {
    id: 'tree.open',
    group: 'panels',
    label: 'Open the file or folder',
    keys: [['Enter'], ['Space']],
  },
  {
    id: 'image.zoom',
    group: 'panels',
    label: 'Zoom an image in or out, or fit it',
    keys: [['+'], ['-'], ['0']],
  },
  {
    id: 'image.pan',
    group: 'panels',
    label: 'Pan a zoomed image',
    keys: [['←'], ['→'], ['↑'], ['↓']],
  },
  {
    id: 'panel.resize',
    group: 'panels',
    label: 'Resize the side panel from its divider',
    keys: [['←'], ['→'], ['Home'], ['End']],
  },
  {
    id: 'session.rename',
    group: 'panels',
    label: 'Save or cancel a session rename',
    keys: [['Enter'], ['Esc']],
  },
]

export function keyLabel(key: string, mac: boolean): string {
  if (key === 'Mod') {
    return mac ? '⌘' : 'Ctrl'
  }
  if (key === 'Alt') {
    return mac ? '⌥' : 'Alt'
  }
  return key
}

// matchShortcuts filters the catalog by a substring of a row's words or its
// keys as the platform names them; an empty query keeps every row.
export function matchShortcuts(
  query: string,
  mac: boolean,
  entries: readonly ShortcutEntry[] = shortcutCatalog,
): ShortcutEntry[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') {
    return [...entries]
  }
  return entries.filter((entry) => {
    const keys = entry.keys
      .map((chord) => chord.map((part) => keyLabel(part, mac)).join('+'))
      .join(' ')
    return `${entryLabel(entry, mac)} ${keys}`.toLowerCase().includes(needle)
  })
}
