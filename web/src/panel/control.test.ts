import { afterEach, describe, expect, it } from 'vitest'

import { landInPanel } from './control'

afterEach(() => document.body.replaceChildren())

function button(attribute: string): HTMLButtonElement {
  const node = document.createElement('button')
  node.setAttribute(attribute, '')
  document.body.append(node)
  return node
}

describe('landInPanel', () => {
  it('hands the focus to the section heading', () => {
    button('data-session-panel-toggle')
    const heading = document.createElement('h2')
    heading.id = 'h'
    heading.tabIndex = -1
    document.body.append(heading)
    landInPanel('h')
    expect(heading).toHaveFocus()
  })

  it('hands it to the toggle when the section went too', () => {
    const toggle = button('data-session-panel-toggle')
    landInPanel('gone')
    expect(toggle).toHaveFocus()
  })

  it('hands it to the toggle when the heading cannot take it', () => {
    const toggle = button('data-session-panel-toggle')
    const hidden = document.createElement('div')
    hidden.hidden = true
    const heading = document.createElement('h2')
    heading.id = 'h'
    hidden.append(heading)
    document.body.append(hidden)
    landInPanel('h')
    expect(toggle).toHaveFocus()
  })
})
