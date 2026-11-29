import { describe, expect, it } from 'vitest'

import type { QuestionBatch, QuestionItem } from '../api/wire'
import {
  answerOf,
  answersOf,
  emptyQuestionDraft,
  hasConfirmStep,
  initialProgress,
  isAnswered,
  progressFor,
  summaryOf,
} from './questions'

const item = (type: QuestionItem['type'], extra: Partial<QuestionItem> = {}): QuestionItem => ({
  id: type,
  type,
  label: '',
  question: `A ${type} question`,
  description: '',
  choices: [
    { id: 'a', label: 'Alpha', description: '' },
    { id: 'b', label: 'Beta', description: '' },
  ],
  ...extra,
})

const batchOf = (...questions: QuestionItem[]): QuestionBatch => ({
  id: 'b1',
  session_id: 's1',
  tool_call_id: '',
  questions,
  confirm_title: '',
  confirm_description: '',
  root_session_id: 's1',
})

describe('questions', () => {
  it('knows when a question is answered', () => {
    expect(isAnswered(item('yes_no'), { ...emptyQuestionDraft, yes: false })).toBe(true)
    expect(isAnswered(item('free_text'), { ...emptyQuestionDraft, text: '  ' })).toBe(false)
    expect(isAnswered(item('single_choice'), { ...emptyQuestionDraft, text: 'Gamma' })).toBe(true)
    expect(isAnswered(item('multi_choice'), emptyQuestionDraft)).toBe(false)
  })

  it('answers each type the way the question service reads it', () => {
    expect(answerOf(item('yes_no'), { ...emptyQuestionDraft, yes: true })).toEqual({ question_id: 'yes_no', yes: true })
    expect(answerOf(item('free_text'), { ...emptyQuestionDraft, text: ' Use the lexer ' })).toEqual({
      question_id: 'free_text',
      fill_in_text: 'Use the lexer',
    })
    expect(answerOf(item('single_choice'), { ...emptyQuestionDraft, selected: ['b'] })).toEqual({
      question_id: 'single_choice',
      selected_ids: ['b'],
    })
    // A typed answer to a single choice replaces the pick, as the TUI's
    // fill-in does.
    expect(answerOf(item('single_choice'), { ...emptyQuestionDraft, selected: ['b'], text: 'Gamma' })).toEqual({
      question_id: 'single_choice',
      fill_in_text: 'Gamma',
    })
    expect(answerOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a', 'b'], text: 'and Gamma' })).toEqual({
      question_id: 'multi_choice',
      selected_ids: ['a', 'b'],
      fill_in_text: 'and Gamma',
    })
    expect(answerOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a'], skipped: true })).toEqual({
      question_id: 'multi_choice',
    })
  })

  it('summarises an answer for the confirm step', () => {
    expect(summaryOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a', 'b'] })).toBe('Alpha, Beta')
    expect(summaryOf(item('yes_no'), { ...emptyQuestionDraft, yes: false })).toBe('No')
    expect(summaryOf(item('free_text'), { ...emptyQuestionDraft, skipped: true })).toBe('Skipped')
    expect(summaryOf(item('single_choice'), { ...emptyQuestionDraft, text: 'Gamma' })).toBe('Gamma')
    expect(summaryOf(item('multi_choice'), { ...emptyQuestionDraft, selected: ['a'], text: 'and Gamma' })).toBe(
      'Alpha, and Gamma',
    )
  })

  it('starts over when a stored progress no longer fits the batch', () => {
    const batch = batchOf(item('yes_no'), item('free_text'))
    expect(progressFor(batch, { index: 5, drafts: [emptyQuestionDraft] })).toEqual(initialProgress(batch))
    const kept = { index: 1, drafts: [{ ...emptyQuestionDraft, yes: true }, emptyQuestionDraft] }
    expect(progressFor(batch, kept)).toBe(kept)
    expect(answersOf(batch, kept)).toEqual([{ question_id: 'yes_no', yes: true }, { question_id: 'free_text' }])
  })

  it('starts over a batch with no stored progress', () => {
    const batch = batchOf(item('yes_no'))
    expect(progressFor(batch, undefined)).toEqual({ index: 0, drafts: [emptyQuestionDraft] })
  })

  // The service pairs an answer with a question by array index
  // (internal/agent/tools/question.go formatAnswers), so every question gets
  // exactly one answer, in batch order, and a skipped one is the id alone.
  it('answers every question in batch order, a skip by id alone', () => {
    const batch = batchOf(item('multi_choice'), item('free_text'), item('yes_no'))
    const progress = {
      index: 3,
      drafts: [
        { ...emptyQuestionDraft, selected: ['a', 'b'], skipped: true },
        { ...emptyQuestionDraft, text: 'Soon' },
        emptyQuestionDraft,
      ],
    }
    expect(answersOf(batch, progress)).toEqual([
      { question_id: 'multi_choice' },
      { question_id: 'free_text', fill_in_text: 'Soon' },
      { question_id: 'yes_no' },
    ])
  })

  it('keeps one answer per question when the drafts run short', () => {
    const batch = batchOf(item('yes_no'), item('free_text'))
    expect(answersOf(batch, { index: 0, drafts: [] })).toEqual([
      { question_id: 'yes_no' },
      { question_id: 'free_text' },
    ])
  })

  it('ends a batch of more than one question on a confirm step', () => {
    expect(hasConfirmStep(batchOf(item('yes_no')))).toBe(false)
    expect(hasConfirmStep(batchOf(item('yes_no'), item('free_text')))).toBe(true)
  })
})
