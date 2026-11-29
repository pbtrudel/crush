// maxAttachmentBytes keeps a prompt's files under the gateway's 32 MiB
// request cap with room for the text and the multipart overhead.
export const maxAttachmentBytes = 31 * 1024 * 1024

// maxAttachmentFileBytes is the largest single file, matching the TUI's
// MaxAttachmentSize (5 MB).
export const maxAttachmentFileBytes = 5 * 1024 * 1024

// maxAttachments bounds one prompt's files.
export const maxAttachments = 20

export interface PendingFile {
  id: string
  file: File
}

// Refusal names a file that did not fit, and which cap it hit.
export interface Refusal {
  name: string
  reason: 'file-size' | 'total-size' | 'count'
}

function sameFile(a: File, b: File): boolean {
  return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified
}

// addFiles appends the incoming files that fit, in order, and names the
// ones it refused. A file already attached is skipped silently: dropping
// the same screenshot twice attaches it once. The count cap is checked
// first, then the file's own cap, then the total: a file that is too big by
// itself says so, and one that only fails on top of the others says that.
export function addFiles(
  current: readonly PendingFile[],
  incoming: readonly File[],
  makeId: () => string,
): { next: PendingFile[]; refused: Refusal[] } {
  const next = [...current]
  const refused: Refusal[] = []
  let total = current.reduce((sum, entry) => sum + entry.file.size, 0)
  for (const file of incoming) {
    if (next.some((entry) => sameFile(entry.file, file))) {
      continue
    }
    if (next.length >= maxAttachments) {
      refused.push({ name: file.name, reason: 'count' })
      continue
    }
    if (file.size > maxAttachmentFileBytes) {
      refused.push({ name: file.name, reason: 'file-size' })
      continue
    }
    if (total + file.size > maxAttachmentBytes) {
      refused.push({ name: file.name, reason: 'total-size' })
      continue
    }
    next.push({ id: makeId(), file })
    total += file.size
  }
  return { next, refused }
}

// refusalText is the toast for a refused file.
export function refusalText(refusal: Refusal): string {
  if (refusal.reason === 'file-size') {
    return `${refusal.name} is over the 5 MB file limit.`
  }
  if (refusal.reason === 'total-size') {
    return `${refusal.name} would take the attachments over 31 MB.`
  }
  return `${refusal.name} was not attached: at most 20 files go with one prompt.`
}

// namesOnly says the clipboard text is just the names of the files on it,
// as Finder and Explorer write a copied selection: the paste is the files,
// not a line of their names.
export function namesOnly(text: string, files: readonly File[]): boolean {
  if (files.length === 0) {
    return false
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length !== files.length) {
    return false
  }
  const names = files.map((file) => file.name).sort()
  return lines.sort().every((line, index) => line === names[index])
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}
