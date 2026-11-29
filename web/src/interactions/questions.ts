import type { QuestionBatch, QuestionItem } from '../api/wire'
import type { QuestionAnswer } from './api'

// QuestionDraft is one question's answer so far: the chosen choice ids,
// the typed text, a yes or no, or a skip.
export interface QuestionDraft {
  selected: string[]
  text: string
  yes: boolean | null
  skipped: boolean
}

// QuestionProgress is where a batch stands: the page on screen and every
// answer so far. index equal to the question count is the confirm step.
export interface QuestionProgress {
  index: number
  drafts: QuestionDraft[]
}

export const emptyQuestionDraft: QuestionDraft = { selected: [], text: '', yes: null, skipped: false }

export function initialProgress(batch: QuestionBatch): QuestionProgress {
  return { index: 0, drafts: batch.questions.map(() => emptyQuestionDraft) }
}

// progressFor answers the stored progress when it still fits the batch,
// and a fresh start otherwise: a batch a later frame replaces keeps the
// person's answers only while every question it had is still there.
export function progressFor(batch: QuestionBatch, stored: QuestionProgress | undefined): QuestionProgress {
  if (
    stored === undefined ||
    stored.drafts.length !== batch.questions.length ||
    stored.index < 0 ||
    stored.index > batch.questions.length
  ) {
    return initialProgress(batch)
  }
  return stored
}

// A batch of one question sends on its own page; a longer one ends on a
// confirm step, as the TUI's form does.
export function hasConfirmStep(batch: QuestionBatch): boolean {
  return batch.questions.length > 1
}

export function isAnswered(item: QuestionItem, draft: QuestionDraft): boolean {
  switch (item.type) {
    case 'yes_no':
      return draft.yes !== null
    case 'free_text':
      return draft.text.trim() !== ''
    default:
      return draft.selected.length > 0 || draft.text.trim() !== ''
  }
}

// answerOf builds the service's answer. A typed answer to a single choice
// replaces the pick; a multiple choice sends both. A skip is the id alone.
export function answerOf(item: QuestionItem, draft: QuestionDraft): QuestionAnswer {
  const answer: QuestionAnswer = { question_id: item.id }
  if (draft.skipped) {
    return answer
  }
  const text = draft.text.trim()
  switch (item.type) {
    case 'yes_no':
      if (draft.yes !== null) {
        answer.yes = draft.yes
      }
      return answer
    case 'free_text':
      if (text !== '') {
        answer.fill_in_text = text
      }
      return answer
    case 'single_choice':
      if (text !== '') {
        answer.fill_in_text = text
      } else if (draft.selected.length > 0) {
        answer.selected_ids = [draft.selected[0]]
      }
      return answer
    case 'multi_choice':
      if (draft.selected.length > 0) {
        answer.selected_ids = [...draft.selected]
      }
      if (text !== '') {
        answer.fill_in_text = text
      }
      return answer
  }
}

// answersOf builds the batch's answers. The question service pairs an
// answer with a question by array index (internal/agent/tools/question.go),
// so this sends exactly one answer per question, in batch order, and a
// skipped question is its id alone.
export function answersOf(batch: QuestionBatch, progress: QuestionProgress): QuestionAnswer[] {
  return batch.questions.map((item, index) => answerOf(item, progress.drafts[index] ?? emptyQuestionDraft))
}

// summaryOf is one line of the confirm step: what will be sent.
export function summaryOf(item: QuestionItem, draft: QuestionDraft): string {
  if (draft.skipped || !isAnswered(item, draft)) {
    return 'Skipped'
  }
  if (item.type === 'yes_no') {
    return draft.yes ? 'Yes' : 'No'
  }
  const labels = item.choices.filter((choice) => draft.selected.includes(choice.id)).map((choice) => choice.label)
  const text = draft.text.trim()
  if (item.type === 'single_choice' && text !== '') {
    return text
  }
  return [...labels, ...(text === '' ? [] : [text])].join(', ')
}
