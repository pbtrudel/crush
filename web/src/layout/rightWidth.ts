// The right column's DSH sizing: it opens at the CSS default (45% of the
// viewport between 320 px and 70%), and a drag keeps it between
// rightMinWidth and the smaller of 70% of the viewport and what leaves
// the conversation its 400 px beside the left sidebar and two 1 px rules.
export const rightMinWidth = 320
export const centerMinWidth = 400
export const rightMaxShare = 0.7
// rightDefaultShare is the sheet's clamp() share, so the resizer's
// aria-valuenow reports the width the panel opens at before a drag.
export const rightDefaultShare = 0.45

// rightMaxWidth is the widest a drag may leave the panel, and never under
// the floor: a window with no room for more answers rightMinWidth.
export function rightMaxWidth(viewport: number, leftWidth: number): number {
  return Math.max(
    rightMinWidth,
    Math.min(Math.floor(viewport * rightMaxShare), viewport - leftWidth - centerMinWidth - 2),
  )
}

// rightSideMinWidth is the narrowest window that holds the columns: the
// sidebar at its current width, the conversation's 400 px, the panel's
// 320 px and the two 1 px rules. A narrower window lays the panel over the
// conversation instead (Ruling R15).
export function rightSideMinWidth(leftWidth: number): number {
  return leftWidth + centerMinWidth + rightMinWidth + 2
}

export function clampRightWidth(px: number, viewport: number, leftWidth: number): number {
  return Math.round(Math.max(rightMinWidth, Math.min(rightMaxWidth(viewport, leftWidth), px)))
}

// defaultRightWidth is the width the sheet sizes the panel to until the
// first drag: 45% of the viewport, or what leaves the conversation its
// 400 px beside the sidebar and two 1 px rules, whichever is smaller. The
// sheet's min()/calc() says the same, so aria-valuenow matches the paint.
export function defaultRightWidth(viewport: number, leftWidth: number): number {
  return Math.round(Math.min(viewport * rightDefaultShare, viewport - leftWidth - centerMinWidth - 2))
}
