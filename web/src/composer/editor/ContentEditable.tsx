// Adapted from DeepSeek Harness
// packages/client/ui-conversation/src/client/input/editor/ComposerContentEditable.tsx
// at 4b399c39a6d1479cd84ca591b4d7c88e24d38a96 (MIT, see
// web/THIRD_PARTY_NOTICES.md). Changed: renamed, the data-composer-input
// marker dropped, and the comments rewritten for Crush.
import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import type { LexicalEditor } from 'lexical'

export interface ContentEditableProps extends HTMLAttributes<HTMLDivElement> {
  // editor is the composer's editor; null renders the same div unbound and
  // inert, so a composer waiting for its session keeps one element tree.
  readonly editor: LexicalEditor | null
  // editable folds the read-only and disabled states into one switch.
  readonly editable: boolean
}

// ContentEditable binds the editor to a resident div. Editability has one
// writer: this component reflects the prop onto the editor.
export function ContentEditable({
  editor,
  editable,
  ...rest
}: ContentEditableProps): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (editor === null || element === null) {
      return
    }
    editor.setRootElement(element)
    return () => {
      editor.setRootElement(null)
    }
  }, [editor])
  useLayoutEffect(() => {
    if (editor !== null) {
      editor.setEditable(editable)
    }
  }, [editor, editable])
  return (
    <div
      ref={ref}
      // setRootElement never touches contenteditable; the binding renders it,
      // and setEditable above keeps the editor's own gate in step.
      contentEditable={editor !== null && editable}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      {...rest}
    />
  )
}
