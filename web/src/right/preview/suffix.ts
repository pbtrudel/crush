// Adapted from DeepSeek Harness
// packages/client/ui-sidebar-documentpreview/src/client/document/suffix.ts
// at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT; see
// web/THIRD_PARTY_NOTICES.md). Kept as it was: the suffix normalization,
// the lowercased last path segment, and the longest declared suffix.
// Changed: the JSDoc became line comments.

// normalizeSuffix lowercases a declared suffix and drops a leading dot.
export function normalizeSuffix(extension: string): string {
  return extension.toLowerCase().replace(/^\./u, '')
}

// documentFileName is the lowercased last segment of a path; `\` counts
// as a separator.
export function documentFileName(path: string): string {
  const normalized = path.replaceAll('\\', '/').toLowerCase()
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

// matchedSuffixLength is the length of the longest declared suffix that
// ends name, or 0 when none does; compound suffixes such as tar.gz work.
export function matchedSuffixLength(name: string, extensions: readonly string[]): number {
  return Math.max(
    0,
    ...extensions
      .map(normalizeSuffix)
      .filter((extension) => name.endsWith(`.${extension}`))
      .map((extension) => extension.length),
  )
}
