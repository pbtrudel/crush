// The right-overlay spec's fixture: the real AppFrame with a side panel,
// served by the Vite dev server so Playwright can hit-test the sidebar
// beside the wide overlay (jsdom does no hit-testing). Only that server
// serves this page; the app's own shell renders no side panel until Task 7.
// It also stands in for the @media rules jsdom never applies.
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'

import AppFrame from '../../src/layout/AppFrame'
import '../../src/theme/index.css'

function Harness() {
  const [open, setOpen] = useState(true)
  return (
    <AppFrame
      sidebar={<p>sessions</p>}
      right={open ? <p>panel</p> : undefined}
      onRightDismiss={() => setOpen(false)}
    >
      <p>conversation</p>
    </AppFrame>
  )
}

const root = document.getElementById('root')
if (!root) {
  throw new Error('the harness page has no #root element')
}

createRoot(root).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
)
