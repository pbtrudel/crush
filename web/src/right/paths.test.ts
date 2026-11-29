import { describe, expect, it } from 'vitest'

import { absolutePath, baseName, joinPath, parentPath, refusedName, workspaceRelative } from './paths'

describe('workspaceRelative', () => {
  it('maps a path under the working directory', () => {
    expect(workspaceRelative('/repo/internal/parser.go', '/repo')).toBe('internal/parser.go')
    expect(workspaceRelative('/repo/a/../b.go', '/repo/')).toBe('b.go')
    expect(workspaceRelative('/repo', '/repo')).toBe('')
  })

  it('takes a relative path as relative to the working directory', () => {
    expect(workspaceRelative('internal/./parser.go', '/repo')).toBe('internal/parser.go')
    expect(workspaceRelative('a.zip', '/repo')).toBe('a.zip')
  })

  it('refuses a path outside', () => {
    expect(workspaceRelative('/repository/a.go', '/repo')).toBeNull()
    expect(workspaceRelative('/etc/passwd', '/repo')).toBeNull()
    expect(workspaceRelative('../a.go', '/repo')).toBeNull()
    expect(workspaceRelative('/repo/../etc/passwd', '/repo')).toBeNull()
    expect(workspaceRelative('', '/repo')).toBeNull()
    // A sibling that starts with the working directory's own name is not
    // inside it: the segments are compared, never the text.
    expect(workspaceRelative('/rootX/a.go', '/root')).toBeNull()
    expect(workspaceRelative('/root/../rootX/a.go', '/root')).toBeNull()
  })

  it('refuses a Windows spelling, a known limitation (R9)', () => {
    expect(workspaceRelative('C:\\repo\\a.go', '/repo')).toBeNull()
    expect(workspaceRelative('/repo\\a.go', '/repo')).toBeNull()
    expect(workspaceRelative('\\\\server\\share\\a.go', '/repo')).toBeNull()
    expect(workspaceRelative('c:/repo/a.go', '/repo')).toBeNull()
  })
})

// Ruling R13: the gateway refuses a name with a backslash anywhere, and a
// top-level name Windows reads as a volume. One predicate answers it for
// the tree, the review tab and the chat's row actions.
describe('refusedName', () => {
  it('refuses the spellings the gateway refuses', () => {
    expect(refusedName('docs')).toBe(false)
    expect(refusedName('internal/parser.go')).toBe(false)
    expect(refusedName('notes\\draft.md')).toBe(true)
    expect(refusedName('C:notes.txt')).toBe(true)
    expect(refusedName('c:')).toBe(true)
    expect(refusedName('internal/C:notes.txt')).toBe(false)
    expect(refusedName('a:b.txt'), 'a top-level letter-colon is a volume').toBe(true)
    // The rule reads the start of the path it is given: an absolute path
    // hides a volume name in its relative tail, so a caller that has the
    // relative path asks about that one.
    expect(refusedName('/repo/C:notes.txt')).toBe(false)
    expect(refusedName('/repo/a\\b.go')).toBe(true)
  })
})

describe('path helpers', () => {
  it('joins, splits and names', () => {
    expect(absolutePath('internal/a.go', '/repo')).toBe('/repo/internal/a.go')
    expect(absolutePath('a.go', '/repo/')).toBe('/repo/a.go')
    expect(absolutePath('', '/repo')).toBe('/repo')
    expect(baseName('internal/parser/parser.go')).toBe('parser.go')
    expect(baseName('README.md')).toBe('README.md')
    expect(parentPath('internal/parser/parser.go')).toBe('internal/parser')
    expect(parentPath('README.md')).toBe('')
    expect(joinPath('', 'docs')).toBe('docs')
    expect(joinPath('docs', 'a.md')).toBe('docs/a.md')
  })
})
