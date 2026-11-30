import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HttpError } from '../../api/http'
import type { FileDiff, FileSummary, RightApi } from '../api'
import { fakeRightApi, rightServices } from '../testing'
import ReviewTab, { fileLabel, maxReviewLines } from './ReviewTab'

const summaries: FileSummary[] = [
  { path: '/repo/internal/parser.go', versions: 2, additions: 1, removals: 1, updated_at: 20 },
  { path: '/repo/docs/guide.md', versions: 2, additions: 3, removals: 0, updated_at: 10 },
  { path: '/elsewhere/notes.md', versions: 1, additions: 0, removals: 0, updated_at: 5, stats_unknown: true },
]

const unified = [
  '--- a/internal/parser.go',
  '+++ b/internal/parser.go',
  '@@ -1,3 +1,3 @@',
  ' package parser',
  ' ',
  '-func Parse() {}',
  '+func Parse() error { return nil }',
  '',
].join('\n')

function diffOf(path: string, overrides: Partial<FileDiff> = {}): FileDiff {
  return {
    path,
    from: 0,
    to: 1,
    old: '',
    new: '',
    unified,
    language: 'go',
    truncated: false,
    unified_cut: false,
    ...overrides,
  }
}

// cutHunks is two hunks whose text was cut inside the second, the way the
// gateway's 1 MiB cut leaves a hunk short of the counts its header declares.
const cutHunks = [
  '--- a/internal/parser.go',
  '+++ b/internal/parser.go',
  '@@ -1,2 +1,2 @@',
  ' package parser',
  '-func Parse() {}',
  '+func Parse() error { return nil }',
  '@@ -10,2 +10,2 @@',
  ' ten',
  '-func Before() {}',
  '',
].join('\n')

// created is a created file's diff cut inside its only hunk: the header
// declares 100 rows and 50 arrived, the way the gateway's 1 MiB cut leaves a
// 14,000-line file.
const created = [
  '--- a/gen/big.txt',
  '+++ b/gen/big.txt',
  '@@ -0,0 +1,100 @@',
  ...Array.from({ length: 50 }, (_, index) => `+line ${index}`),
  '',
].join('\n')

// patch is a diff of `count` added lines: one hunk header, every line after
// it an add.
function patch(count: number, text = 'line'): string {
  const lines = Array.from({ length: count }, (_, index) => `+${text} ${index}`)
  return ['--- a/a.go', '+++ b/a.go', `@@ -0,0 +1,${count} @@`, ...lines, ''].join('\n')
}

function tabOf(target: string) {
  return { id: 't3', kind: 'review' as const, target }
}

// deferredList is a list read that answers when the test says so, so a
// refresh can be seen in flight.
function deferredList() {
  let resolve: (files: FileSummary[]) => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<FileSummary[]>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// deferred is a read that answers when the test says so, so an answer can
// land after the tab has moved on.
function deferred() {
  let resolve: (diff: FileDiff) => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<FileDiff>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderReview(target = '', overrides: Partial<RightApi> = {}) {
  const api = fakeRightApi({
    sessionFiles: vi.fn(async () => summaries),
    fileDiff: vi.fn(async (_sessionId: string, path: string) => diffOf(path)),
    ...overrides,
  })
  const services = rightServices(api)
  const retarget = vi.fn()
  const open = vi.fn()
  const view = render(
    <ReviewTab tab={tabOf(target)} sessionId="s1" services={services} open={open} retarget={retarget} />,
  )
  return { ...view, api, services, retarget, open }
}

// filesChanged applies the snapshot frame the gateway sends when a run's
// files move, which bumps the session's filesRevision.
function filesChanged(services: ReturnType<typeof rightServices>) {
  act(() => {
    services.store.applyFrame({
      seq: 1,
      type: 'session_snapshot',
      sessionId: 's1',
      payload: { session_id: 's1', messages: [], has_more: false, files: [], busy: false, queued: [] },
    })
  })
}

describe('fileLabel', () => {
  it('names a file by its working-directory path and its counts', () => {
    expect(fileLabel(summaries[0], '/repo')).toBe('internal/parser.go  +1 −1')
    expect(fileLabel(summaries[2], '/repo')).toBe('/elsewhere/notes.md  (not counted)')
  })
})

describe('ReviewTab', () => {
  it('lists the changed files and shows the first one’s diff', async () => {
    const { api, container } = renderReview()
    const select = await screen.findByRole('combobox', { name: 'Changed file' })
    expect([...select.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
      'internal/parser.go  +1 −1',
      'docs/guide.md  +3 −0',
      '/elsewhere/notes.md  (not counted)',
    ])
    expect(select).toHaveValue('/repo/internal/parser.go')
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    expect(container.querySelector('[data-kind="del"]')).toHaveTextContent('func Parse() {}')
    expect(api.fileDiff).toHaveBeenCalledWith('s1', '/repo/internal/parser.go', expect.any(AbortSignal))
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(screen.getByText('−1')).toBeInTheDocument()
  })

  it('shows its target and retargets from the selector', async () => {
    const { api, retarget } = renderReview('/repo/docs/guide.md')
    const select = await screen.findByRole('combobox', { name: 'Changed file' })
    expect(select).toHaveValue('/repo/docs/guide.md')
    await vi.waitFor(() =>
      expect(api.fileDiff).toHaveBeenCalledWith('s1', '/repo/docs/guide.md', expect.any(AbortSignal)),
    )
    await userEvent.selectOptions(select, '/elsewhere/notes.md')
    expect(retarget).toHaveBeenCalledWith('/elsewhere/notes.md')
  })

  it('opens a file inside the working directory, and says why not outside it', async () => {
    const { open, rerender, services } = renderReview()
    await userEvent.click(await screen.findByRole('button', { name: 'Open parser.go' }))
    expect(open).toHaveBeenCalledWith('preview', 'internal/parser.go')
    rerender(
      <ReviewTab
        tab={tabOf('/elsewhere/notes.md')}
        sessionId="s1"
        services={services}
        open={open}
        retarget={vi.fn()}
      />,
    )
    const outside = await screen.findByRole('button', { name: 'Open notes.md' })
    expect(outside).toHaveAttribute('aria-disabled', 'true')
    expect(outside).toHaveAttribute('title', 'This file is outside the working directory.')
    await userEvent.click(outside)
    expect(open).toHaveBeenCalledTimes(1)
  })

  // Ruling R13 and R9: a name the gateway refuses is listed but offers no
  // preview, worded by the spelling rather than by a path outside the tree.
  it('never opens a name the gateway refuses', async () => {
    const open = vi.fn()
    const services = rightServices(
      fakeRightApi({
        sessionFiles: vi.fn(async () => [
          { path: '/repo/drafts/notes\\draft.md', versions: 1, additions: 2, removals: 0, updated_at: 3 },
        ]),
      }),
    )
    render(
      <ReviewTab tab={tabOf('')} sessionId="s1" services={services} open={open} retarget={vi.fn()} />,
    )
    const refused = await screen.findByRole('button', { name: 'Open notes\\draft.md' })
    expect(refused).toHaveAttribute('aria-disabled', 'true')
    expect(refused).toHaveAttribute('title', 'This name cannot be opened in the side panel.')
    await userEvent.click(refused)
    expect(open).not.toHaveBeenCalled()
  })

  // Ruling R13 and R9, folded in from Task 13's review: a file the session
  // changed at <wd>/C:notes.txt maps to the relative path C:notes.txt, which
  // the gateway reads as a volume and refuses. The absolute history path
  // the list carries does not say so, so the refusal is read off the
  // relative path the Open control would ask for.
  it('never opens a top-level name the gateway refuses', async () => {
    const open = vi.fn()
    const services = rightServices(
      fakeRightApi({
        sessionFiles: vi.fn(async () => [
          { path: '/repo/C:notes.txt', versions: 1, additions: 1, removals: 0, updated_at: 3 },
        ]),
      }),
    )
    render(
      <ReviewTab tab={tabOf('')} sessionId="s1" services={services} open={open} retarget={vi.fn()} />,
    )
    const refused = await screen.findByRole('button', { name: 'Open C:notes.txt' })
    expect(refused).toHaveAttribute('aria-disabled', 'true')
    expect(refused).toHaveAttribute('title', 'This name cannot be opened in the side panel.')
    await userEvent.click(refused)
    expect(open).not.toHaveBeenCalled()
  })

  // Task 12 carry: a target the list does not name has no changes to show.
  // Falling back to the first file would draw another file's diff under
  // this tab's name.
  it('says a target the list does not name has no changes yet', async () => {
    const { api } = renderReview('/repo/internal/gone.go')
    expect(await screen.findByText('This file has no changes yet.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Changed file' })).toHaveValue('/repo/internal/gone.go')
    expect(api.fileDiff).not.toHaveBeenCalled()
  })

  it('reads the list again when the session’s files change', async () => {
    const { api, services } = renderReview()
    await screen.findByRole('combobox', { name: 'Changed file' })
    expect(api.sessionFiles).toHaveBeenCalledTimes(1)
    filesChanged(services)
    await vi.waitFor(() => expect(api.sessionFiles).toHaveBeenCalledTimes(2))
  })

  // Ruling R12: a subagent's late edit reaches the list on the next parent
  // event or on Refresh; the tab reads again when it is shown, which is
  // its mount.
  it('reads the list again on Refresh and when the tab is shown again', async () => {
    const { api, unmount } = renderReview()
    await screen.findByRole('combobox', { name: 'Changed file' })
    await userEvent.click(screen.getByRole('button', { name: 'Refresh the changed files' }))
    await vi.waitFor(() => expect(api.sessionFiles).toHaveBeenCalledTimes(2))
    unmount()
    render(
      <ReviewTab
        tab={tabOf('')}
        sessionId="s1"
        services={rightServices(api)}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    await vi.waitFor(() => expect(api.sessionFiles).toHaveBeenCalledTimes(3))
  })

  it('says when the session has changed nothing', async () => {
    renderReview('', { sessionFiles: vi.fn(async () => []) })
    expect(await screen.findByText('This session has not changed any files yet.')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('says when a file is too large to diff', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) =>
      diffOf(path, { truncated: true, unified: '' }),
    )
    renderReview('', { fileDiff })
    expect(await screen.findByText('This file is too large to diff.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Diff' })).toBeNull()
  })

  // The gateway cuts the unified text at a line break, which can leave the
  // last hunk half there. jsdiff refuses the whole text then, and the tab
  // drew "No changes" for a diff it had most of: the complete hunks are
  // drawn, and the note says the rest was cut.
  it('draws every hunk that arrived of a diff the gateway cut, and says it is cut', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) =>
      diffOf(path, { truncated: true, unified: cutHunks }),
    )
    const { container } = renderReview('', { fileDiff })
    expect(await screen.findByText('The diff is cut at 1 MiB.')).toBeInTheDocument()
    const region = screen.getByRole('group', { name: 'Diff' })
    expect(region.querySelector('[data-kind="add"]')).toHaveTextContent('func Parse() error { return nil }')
    expect(container.textContent, 'the half hunk keeps the rows that arrived').toContain('func Before() {}')
    expect(screen.queryByText('No changes')).toBeNull()
  })

  // truncated also marks an answer whose old and new sides pushed it over
  // 1 MiB while the unified text arrived whole: nothing is missing from
  // what the tab draws, so it takes no note.
  it('shows no cut note when the unified text arrived whole', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) => diffOf(path, { truncated: true }))
    renderReview('', { fileDiff })
    expect(await screen.findByRole('group', { name: 'Diff' })).toBeInTheDocument()
    expect(screen.getByText('func Parse() error { return nil }')).toBeInTheDocument()
    expect(screen.queryByText('The diff is cut at 1 MiB.')).toBeNull()
  })

  // One hunk is all a created file has: the rows that arrived are drawn
  // under a header counting them, with the note beside them (no "No
  // changes" over a diff the gateway holds most of).
  it('draws the rows of a cut single-hunk diff, and says it is cut', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) =>
      diffOf(path, { truncated: true, unified: created }),
    )
    const { container } = renderReview('', { fileDiff })
    expect(await screen.findByText('The diff is cut at 1 MiB.')).toBeInTheDocument()
    await vi.waitFor(() => expect(container.querySelectorAll('[data-kind="add"]')).toHaveLength(50))
    // jsdiff numbers a hunk that holds no old lines from 1.
    expect(screen.getByText('@@ -1,0 +1,50 @@')).toBeInTheDocument()
    expect(screen.queryByText('No changes')).toBeNull()
  })

  // Ruling R23: the gateway marks a cut unified text on the wire, so a cut
  // that landed between hunks takes the note too (the parse drops nothing
  // then).
  it('takes the cut note from the gateway flag when the cut landed between hunks', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) =>
      diffOf(path, { truncated: true, unified_cut: true }),
    )
    renderReview('', { fileDiff })
    expect(await screen.findByRole('group', { name: 'Diff' })).toBeInTheDocument()
    expect(screen.getByText('func Parse() error { return nil }')).toBeInTheDocument()
    expect(screen.getByText('The diff is cut at 1 MiB.')).toBeInTheDocument()
  })

  it('caps a huge diff and says where it stops', async () => {
    const fileDiff = vi.fn(async (_sessionId: string, path: string) =>
      diffOf(path, { unified: patch(maxReviewLines + 100) }),
    )
    const { container } = renderReview('', { fileDiff })
    expect(await screen.findByText('Showing the first 5,000 lines of the diff.')).toBeInTheDocument()
    // The hunk header is one of the 5,000 rows shown.
    await vi.waitFor(() =>
      expect(container.querySelectorAll('[data-kind="add"]')).toHaveLength(maxReviewLines - 1),
    )
  })

  it('wraps on request', async () => {
    const { container } = renderReview()
    await vi.waitFor(() => expect(container.querySelector('pre')).not.toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Wrap lines' }))
    expect(screen.getByRole('button', { name: 'Wrap lines' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('pre')?.getAttribute('data-wrap')).toBe('true')
  })

  // The diff is one named, focusable region drawn as React text: no nested
  // scroll region a keyboard cannot reach (axe's scrollable-region-focusable).
  it('draws the diff in one focusable named region, as text', async () => {
    const { container } = renderReview()
    const region = await screen.findByRole('group', { name: 'Diff' })
    await vi.waitFor(() => expect(region.querySelector('[data-kind="add"]')).not.toBeNull())
    expect(region).toHaveAttribute('tabindex', '0')
    expect(container.querySelectorAll('[role="group"]')).toHaveLength(1)
    expect(region.textContent, 'the added line is text, not markup').toContain('func Parse() error { return nil }')
  })

  // M5 adds no live region: a loading line, a refusal and a count are plain
  // text, and no control carries an inline style.
  it('adds no live region and no inline style', async () => {
    const { container } = renderReview()
    await screen.findByRole('group', { name: 'Diff' })
    expect(container.querySelector('[aria-live]')).toBeNull()
    expect(container.querySelector('[style]')).toBeNull()
  })

  // A control the list takes away must not drop the keyboard to the body:
  // the Refresh control, which stays, takes the focus (Ruling M27, through
  // land).
  it('keeps the focus in the tab when the list takes the control away', async () => {
    const sessionFiles = vi.fn().mockResolvedValueOnce(summaries).mockResolvedValueOnce([])
    const { services } = renderReview('', { sessionFiles })
    const open = await screen.findByRole('button', { name: 'Open parser.go' })
    await vi.waitFor(() => expect(services.api.fileDiff).toHaveBeenCalled())
    open.focus()
    expect(document.activeElement).toBe(open)
    filesChanged(services)
    expect(await screen.findByText('This session has not changed any files yet.')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh the changed files' }))
  })

  // The carry's own removal: the target the person was reviewing leaves the
  // list, so the Open control goes. The select stays, holding the target as
  // a file with no changes yet, and takes the focus from the control that
  // went.
  it('keeps the focus on the selector when the target leaves the list', async () => {
    const sessionFiles = vi.fn().mockResolvedValueOnce(summaries).mockResolvedValueOnce([summaries[1]])
    const { services } = renderReview('/repo/internal/parser.go', { sessionFiles })
    const open = await screen.findByRole('button', { name: 'Open parser.go' })
    await vi.waitFor(() => expect(services.api.fileDiff).toHaveBeenCalled())
    open.focus()
    filesChanged(services)
    expect(await screen.findByText('This file has no changes yet.')).toBeInTheDocument()
    const select = screen.getByRole('combobox', { name: 'Changed file' })
    expect(select).toHaveValue('/repo/internal/parser.go')
    expect(document.activeElement).toBe(select)
  })

  // A read the caller aborted is not an answer, and an answer for a target
  // the tab left behind never replaces the one it shows now.
  it('never draws a late answer for a target it left', async () => {
    const first = deferred()
    const fileDiff = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce(diffOf('/repo/docs/guide.md', { unified: patch(1) }))
    const { rerender, services, container } = renderReview('', { fileDiff })
    await screen.findByRole('combobox', { name: 'Changed file' })
    rerender(
      <ReviewTab
        tab={tabOf('/repo/docs/guide.md')}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    await act(async () => {
      first.resolve(diffOf('/repo/internal/parser.go', { unified: patch(1, 'parser line') }))
    })
    expect(screen.queryByText(/parser line/)).toBeNull()
    expect(container.querySelector('[data-kind="add"]')).toHaveTextContent('line 0')
  })

  it('never words a read the caller aborted', async () => {
    const first = deferred()
    const fileDiff = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce(diffOf('/repo/docs/guide.md', { unified: patch(1) }))
    const { rerender, services, container } = renderReview('', { fileDiff })
    await screen.findByRole('combobox', { name: 'Changed file' })
    rerender(
      <ReviewTab
        tab={tabOf('/repo/docs/guide.md')}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    await act(async () => {
      first.reject(new Error('the old read failed'))
    })
    expect(screen.queryByText('The diff could not be read.')).toBeNull()
    expect(container.querySelector('[data-kind="add"]')).toHaveTextContent('line 0')
  })

  // A file gaining a version is read again under the diff on screen, so a
  // reader does not lose it (and its scroll) to a run's file event.
  it('keeps the diff on screen while it reads the same file again', async () => {
    const second = deferred()
    const fileDiff = vi
      .fn()
      .mockResolvedValueOnce(diffOf('/repo/internal/parser.go', { unified: patch(1, 'first') }))
      .mockImplementationOnce(() => second.promise)
    const sessionFiles = vi
      .fn()
      .mockResolvedValueOnce(summaries)
      .mockResolvedValueOnce([{ ...summaries[0], versions: 3, updated_at: 30 }, summaries[1]])
    const { services, container } = renderReview('', { sessionFiles, fileDiff })
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    filesChanged(services)
    await vi.waitFor(() => expect(fileDiff).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Loading the diff…')).toBeNull()
    expect(container.querySelector('[data-kind="add"]')).toHaveTextContent('first 0')
    await act(async () => {
      second.resolve(diffOf('/repo/internal/parser.go', { unified: patch(1, 'second') }))
    })
    expect(container.querySelector('[data-kind="add"]')).toHaveTextContent('second 0')
  })

  it('never draws the old file’s diff under a new one', async () => {
    const second = deferred()
    const fileDiff = vi
      .fn()
      .mockResolvedValueOnce(diffOf('/repo/internal/parser.go'))
      .mockImplementationOnce(() => second.promise)
    const { rerender, services, container } = renderReview('', { fileDiff })
    await vi.waitFor(() => expect(container.querySelector('[data-kind="add"]')).not.toBeNull())
    rerender(
      <ReviewTab
        tab={tabOf('/repo/docs/guide.md')}
        sessionId="s1"
        services={services}
        open={vi.fn()}
        retarget={vi.fn()}
      />,
    )
    expect(screen.queryByText('func Parse() error { return nil }')).toBeNull()
    expect(screen.getByText('Loading the diff…')).toBeInTheDocument()
    await act(async () => {
      second.resolve(diffOf('/repo/docs/guide.md', { unified: patch(1) }))
    })
    expect(container.querySelector('[data-kind="add"]')).toHaveTextContent('line 0')
  })

  // The gateway's code decides the sentence; a failure it does not name is
  // the diff's own fixed sentence.
  it('words a refused diff with readProblem and tries again', async () => {
    const fileDiff = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(0, 'timeout', 'server text'))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(diffOf('/repo/internal/parser.go'))
    renderReview('', { fileDiff })
    expect(await screen.findByText('Crush did not answer in time. Try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('The diff could not be read.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('group', { name: 'Diff' })).toBeInTheDocument()
  })

  // Each refusal the diff route has reads as a diff refusal, one sentence
  // per situation; a code no one names is the diff's own generic sentence.
  it('words each refused diff by its code', async () => {
    const cases: [HttpError, string][] = [
      [new HttpError(404, 'unknown_path', 'server text'), "This file is no longer in the session's history."],
      [new HttpError(400, 'bad_version', 'server text'), "The versions asked for are not in this file's history."],
      [new HttpError(500, 'unknown', 'server text'), 'The diff could not be read.'],
    ]
    for (const [cause, sentence] of cases) {
      const fileDiff = vi.fn(async () => {
        throw cause
      })
      const view = renderReview('', { fileDiff })
      expect(await screen.findByText(sentence)).toBeInTheDocument()
      view.unmount()
    }
  })

  it('words a refused list and tries again', async () => {
    const sessionFiles = vi
      .fn()
      .mockRejectedValueOnce(new HttpError(0, 'timeout', 'server text'))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(summaries)
    renderReview('', { sessionFiles })
    expect(await screen.findByText('Crush did not answer in time. Try again.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('The changed files could not be listed.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('combobox', { name: 'Changed file' })).toBeInTheDocument()
  })

  // A refresh that fails after a good read keeps every file on screen and
  // says the read failed, with a way to try again.
  it('keeps the listed files when a refresh fails, and says so', async () => {
    const third = deferredList()
    const sessionFiles = vi
      .fn()
      .mockResolvedValueOnce(summaries)
      .mockRejectedValueOnce(new Error('boom'))
      .mockImplementationOnce(() => third.promise)
    const { services } = renderReview('', { sessionFiles })
    await screen.findByRole('combobox', { name: 'Changed file' })
    filesChanged(services)
    expect(await screen.findByText('The changed files could not be listed.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Changed file' })).toHaveValue('/repo/internal/parser.go')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    // The retry says it is running, and the failure stays until it answers.
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('The changed files could not be listed.')).toBeInTheDocument()
    await act(async () => {
      third.resolve(summaries)
    })
    await vi.waitFor(() => expect(screen.queryByText('The changed files could not be listed.')).toBeNull())
    expect(screen.getByRole('combobox', { name: 'Changed file' })).toBeInTheDocument()
  })

  // Only a read the person started marks the Refresh control: a session
  // event's re-read is the session's, and the control keeps its name.
  it('leaves the Refresh control alone when a session event re-reads the list', async () => {
    const second = deferredList()
    const sessionFiles = vi.fn().mockResolvedValueOnce(summaries).mockImplementationOnce(() => second.promise)
    const { services } = renderReview('', { sessionFiles })
    await screen.findByRole('button', { name: 'Refresh the changed files' })
    filesChanged(services)
    await vi.waitFor(() => expect(sessionFiles).toHaveBeenCalledTimes(2))
    const idle = screen.getByRole('button', { name: 'Refresh the changed files' })
    expect(idle).not.toHaveAttribute('aria-busy')
    await act(async () => {
      second.resolve(summaries)
    })
    expect(screen.getByRole('button', { name: 'Refresh the changed files' })).not.toHaveAttribute('aria-busy')
  })

  // A re-read says so on the control that started it, which is where the
  // keyboard is: no new live region, and the focus stays on the button.
  it('says a re-read is running on the Refresh control, which keeps the focus', async () => {
    const second = deferredList()
    const sessionFiles = vi.fn().mockResolvedValueOnce(summaries).mockImplementationOnce(() => second.promise)
    renderReview('', { sessionFiles })
    const refresh = await screen.findByRole('button', { name: 'Refresh the changed files' })
    expect(refresh).not.toHaveAttribute('aria-busy')
    expect(document.activeElement, 'the mount read does not say it is refreshing').not.toHaveAttribute(
      'aria-label',
      'Refreshing the changed files',
    )
    await userEvent.click(refresh)
    const busy = screen.getByRole('button', { name: 'Refreshing the changed files' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(document.activeElement).toBe(busy)
    await act(async () => {
      second.resolve(summaries)
    })
    const idle = screen.getByRole('button', { name: 'Refresh the changed files' })
    expect(idle).not.toHaveAttribute('aria-busy')
    expect(document.activeElement).toBe(idle)
  })

  // StrictMode mounts the effects twice: the first read is aborted, and
  // neither the list nor the diff is drawn twice.
  it('survives StrictMode’s double mount', async () => {
    const sessionFiles = vi.fn(async () => summaries)
    const fileDiff = vi.fn(async (_sessionId: string, path: string) => diffOf(path))
    const services = rightServices(fakeRightApi({ sessionFiles, fileDiff }))
    const view = render(
      <StrictMode>
        <ReviewTab tab={tabOf('')} sessionId="s1" services={services} open={vi.fn()} retarget={vi.fn()} />
      </StrictMode>,
    )
    expect(await screen.findByRole('combobox', { name: 'Changed file' })).toBeInTheDocument()
    await vi.waitFor(() => expect(view.container.querySelector('[data-kind="add"]')).not.toBeNull())
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    expect(view.container.querySelectorAll('[role="group"]')).toHaveLength(1)
  })

  // The list is newest first, and the version and time of the selected file
  // decide when the diff is read again.
  it('reads the diff again when the selected file gains a version', async () => {
    const sessionFiles = vi
      .fn()
      .mockResolvedValueOnce(summaries)
      .mockResolvedValueOnce([{ ...summaries[0], versions: 3, updated_at: 30 }, summaries[1]])
    const { services } = renderReview('', { sessionFiles })
    await vi.waitFor(() => expect(services.api.fileDiff).toHaveBeenCalledTimes(1))
    filesChanged(services)
    await vi.waitFor(() => expect(services.api.fileDiff).toHaveBeenCalledTimes(2))
    expect(services.api.fileDiff).toHaveBeenLastCalledWith('s1', '/repo/internal/parser.go', expect.any(AbortSignal))
  })
})
