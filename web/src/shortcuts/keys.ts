// isMacPlatform tells macOS, where Mod is Cmd.
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

// isReferenceChord is Mod+/ with no Alt. A layout whose slash needs Shift
// (Shift+7 on a German keyboard) still produces "/", so a "/" key passes
// whatever produced it; the slash key with Shift is "?", which does not.
export function isReferenceChord(event: KeyboardEvent, mac: boolean): boolean {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!mod || event.altKey) {
    return false
  }
  if (event.key === '/') {
    return true
  }
  return event.code === 'Slash' && !event.shiftKey && event.key !== '?'
}
