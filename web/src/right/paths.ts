// paths.ts maps the paths tools and the history name (absolute, under the
// working directory) to the slash-separated relative paths the workspace
// routes take. The gateway checks every path again; these only decide
// what the tab offers to open.

// normalize drops empty and "." segments and resolves "..". It answers
// null for a ".." that climbs past the start.
function normalize(parts: string[]): string[] | null {
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      if (out.length === 0) {
        return null
      }
      out.pop()
      continue
    }
    out.push(part)
  }
  return out
}

// refusedName reports a path the gateway refuses to open: a backslash
// anywhere, or a name whose first segment starts with a letter and a
// colon, which Windows reads as a volume (Ruling R13, the R9 spelling
// rule). Such a file is listed but never opened. It reads the start of the
// path it is given, so a caller holding the absolute form asks about the
// relative one it maps to.
export function refusedName(path: string): boolean {
  if (path.includes('\\')) {
    return true
  }
  const first = path.charAt(0)
  const letter = (first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z')
  return letter && path.charAt(1) === ':'
}

// workspaceRelative answers path relative to workingDir, '' for the
// working directory itself, or null for a path outside it. A relative
// path is taken as relative to the working directory already.
export function workspaceRelative(path: string, workingDir: string): string | null {
  if (path === '' || refusedName(path)) {
    return null
  }
  if (!path.startsWith('/')) {
    const parts = normalize(path.split('/'))
    return parts === null ? null : parts.join('/')
  }
  const root = normalize(workingDir.split('/'))
  const target = normalize(path.split('/'))
  if (root === null || target === null) {
    return null
  }
  // The segments are compared, never the text: /rootX is not under /root.
  if (target.length < root.length || root.some((part, index) => target[index] !== part)) {
    return null
  }
  return target.slice(root.length).join('/')
}

// absolutePath is rel under workingDir, the form the history keys use.
export function absolutePath(rel: string, workingDir: string): string {
  const root = workingDir.endsWith('/') ? workingDir.slice(0, -1) : workingDir
  return rel === '' ? root : `${root}/${rel}`
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function parentPath(rel: string): string {
  const slash = rel.lastIndexOf('/')
  return slash === -1 ? '' : rel.slice(0, slash)
}

export function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}
