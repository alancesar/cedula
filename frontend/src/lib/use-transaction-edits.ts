import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { listText, merchantsOf, placesText, savedText, whoText } from '@/lib/edit-text'
import { transactionsText } from '@/lib/statement-text'
import { findOthers, judge, readAll, sendEdit, type Edit } from '@/lib/transaction-edits'

/** Whether the merchants' other transactions change too. Nothing does until then. */
export type Question = {
  id: number
  edit: Edit & { kind: 'category' }
  /** The others, without the ones edited after the question came up. */
  refs: string[]
}

export type Problem = {
  id: number
  title: string
  text: string
  /** Asks again what is stored. An edit is never sent again by itself. */
  unverified?: Job
}

type Job = {
  edit: Edit
  /** The edit whose question this one answers. */
  answerTo: Edit | null
  /** Returns whether the refusal was shown where the choice was made. */
  onRefusal?: (message: string) => boolean
}

type State = {
  /** Waiting to be sent, answered or read again: their rows are locked. */
  jobs: Job[]
  /** Edits whose result is not known yet, sent or not. */
  pending: number
  saved: { id: number; text: string; isCategory: boolean } | null
  problems: Problem[]
  questions: Question[]
}

const initial: State = { jobs: [], pending: 0, saved: null, problems: [], questions: [] }

let lastId = 0

/**
 * Saves the edits one at a time, in order, and says what happened to each one.
 * Nothing shows as saved before the API answers and the list is read again.
 *
 * `scope` is the statement in the address. When it changes, or the page closes,
 * nothing else is sent and late answers only refresh the cache.
 */
export function useTransactionEdits(scope: string | null) {
  const queryClient = useQueryClient()
  const [state, setState] = useState(initial)
  // Two events can come before React renders again: actions decide on this.
  const latest = useRef(state)
  const queue = useRef<Job[]>([])
  const isWorking = useRef(false)
  const visit = useRef(0)

  function update(change: (now: State) => Partial<State>) {
    latest.current = { ...latest.current, ...change(latest.current) }
    setState(latest.current)
  }

  function reset() {
    visit.current++
    queue.current = []
    update(() => initial)
  }

  useEffect(() => reset, [scope])

  /** Returns false when one of the rows is still being saved: nothing is sent. */
  function submit(edit: Edit, onRefusal?: Job['onRefusal']): boolean {
    const locked = rowsOf(latest.current.jobs)
    if (edit.groups.length === 0 || edit.groups.some(({ ref }) => locked.has(ref))) return false
    enqueue({ edit, answerTo: null, onRefusal })
    return true
  }

  function enqueue(job: Job) {
    const { edit } = job
    const refs = rowsOf([job])
    update((now) => ({
      jobs: [...now.jobs, job],
      pending: now.pending + 1,
      saved: null,
      questions: edit.kind === 'tags' ? now.questions : withoutRows(now.questions, refs),
      // What is stored will no longer tell whether the older edit was saved.
      problems: now.problems.map(({ unverified, ...problem }) =>
        unverified && !unverified.edit.groups.some(({ ref }) => refs.has(ref))
          ? { ...problem, unverified }
          : problem,
      ),
    }))
    queue.current.push(job)
    void work()
  }

  async function work() {
    if (isWorking.current) return
    isWorking.current = true
    for (let job = queue.current.shift(); job; job = queue.current.shift()) await perform(job)
    isWorking.current = false
  }

  async function perform(job: Job) {
    const thisVisit = visit.current
    const isHere = () => visit.current === thisVisit
    let savedNow: State['saved'] = null
    try {
      const others = await sendEdit(job.edit)
      if (isHere()) savedNow = succeed(job, others)
    } catch (error) {
      if (error instanceof ApiError) {
        if (isHere()) refuse(job, error)
      } else {
        // Before anything else is sent, which would hide what happened to this one.
        savedNow = await verify(job, isHere)
      }
    }
    if (isHere()) update((now) => ({ pending: now.pending - 1 }))
    // Even when the user left: other pages show this data too.
    await queryClient.invalidateQueries()
    if (isHere()) {
      update((now) => ({ jobs: without(now.jobs, [job]), saved: savedNow ?? now.saved }))
    }
  }

  function succeed({ edit, answerTo }: Job, others: string[]): State['saved'] {
    // Answering a question never asks another.
    if (edit.kind === 'category' && answerTo === null && others.length > 0) {
      const question = { id: ++lastId, edit, refs: others }
      update((now) => ({ questions: [...now.questions, question] }))
    }
    const text = answerTo ? `Os outros também: ${savedText(edit)}` : savedText(edit)
    return { id: ++lastId, text, isCategory: edit.kind === 'category' }
  }

  function refuse({ edit, answerTo, onRefusal }: Job, { code, message }: ApiError) {
    const isStale = code === 'stale_transactions'
    const unsent = isStale ? cancelQueue() : ''
    if (answerTo) {
      const reason = isStale ? 'Uma fatura mudou enquanto a pergunta estava aberta.' : message
      return report({
        title: 'Os outros lançamentos não mudaram',
        text: `A mudança em ${whoText(answerTo.groups)} foi salva. ${othersText(edit)} como estavam. ${reason}${unsent}`,
      })
    }
    if (isStale) {
      return report({
        title: 'A fatura mudou. Nada foi alterado',
        text: `${whoText(edit.groups)}: a lista foi atualizada. Escolha de novo.${unsent}`,
      })
    }
    if (onRefusal?.(message)) return
    report({ title: 'Nada foi alterado', text: `${whoText(edit.groups)}: ${message}` })
  }

  /** Reads what is stored after an answer was lost, and says only what that shows. */
  async function verify(job: Job, isHere: () => boolean): Promise<State['saved']> {
    const { edit, answerTo } = job
    // The others can be in statements that are not on screen.
    const who = answerTo
      ? `os outros de ${whoText(answerTo.groups)} (${placesText(edit.groups)})`
      : whoText(edit.groups)
    const verb = answerTo || edit.groups.length > 1 ? 'continuam' : 'continua'
    let all
    try {
      all = await readAll()
    } catch {
      if (isHere()) {
        report({
          title: 'Não deu para confirmar a mudança',
          text: `O aplicativo não respondeu, e a mudança em ${who} pode ter sido salva ou não.${notAsked(job)}${cancelQueue()}`,
          unverified: job,
        })
      }
      return null
    }
    if (!isHere()) return null
    const result = judge(edit, all)
    if (result === 'saved') {
      const saved = succeed(job, findOthers(edit, all))
      return saved && { ...saved, text: `O aplicativo não respondeu, mas a mudança foi salva. ${saved.text}` }
    }
    report(
      result === 'not-saved'
        ? {
            title: 'A mudança não aparece como salva',
            text: `O aplicativo não respondeu, e ${who} ${verb} como antes. Escolha de novo.${cancelQueue()}`,
          }
        : {
            title: 'Não deu para confirmar a mudança',
            text: `O aplicativo não respondeu, e os dados não mostram se a mudança em ${who} foi salva. Confira antes de escolher de novo.${notAsked(job)}${cancelQueue()}`,
          },
    )
    return null
  }

  /** From the button, when not even the reading had an answer. */
  async function verifyAgain(problem: Problem) {
    const { unverified: job } = problem
    if (!job || !latest.current.problems.includes(problem)) return
    dismiss(problem.id)
    const thisVisit = visit.current
    const isHere = () => visit.current === thisVisit
    update((now) => ({ pending: now.pending + 1, jobs: [...now.jobs, job] }))
    const saved = await verify(job, isHere)
    if (isHere()) update((now) => ({ pending: now.pending - 1 }))
    await queryClient.invalidateQueries()
    if (isHere()) {
      update((now) => ({ jobs: without(now.jobs, [job]), saved: saved ?? now.saved }))
    }
  }

  function report(problem: Omit<Problem, 'id'>) {
    update((now) => ({ problems: [...now.problems, { id: ++lastId, ...problem }] }))
  }

  function dismiss(id: number) {
    update((now) => ({ problems: now.problems.filter((each) => each.id !== id) }))
  }

  const dismissSaved = useCallback((id: number) => {
    if (latest.current.saved?.id === id) update(() => ({ saved: null }))
  }, [])

  /** Drops what was not sent, and says so: it was chosen on a list that is now old. */
  function cancelQueue(): string {
    const jobs = queue.current
    if (jobs.length === 0) return ''
    queue.current = []
    update((now) => ({
      pending: now.pending - jobs.length,
      jobs: without(now.jobs, jobs),
    }))
    const who = listText(jobs.map(({ edit }) => whoText(edit.groups)))
    return jobs.length === 1
      ? ` Outra escolha não foi enviada: ${who}.`
      : ` Outras ${jobs.length} escolhas não foram enviadas: ${who}.`
  }

  /**
   * Changes the others that the user ticked, if any. A question has one answer,
   * and it is always sent: a row still locked is only being read again, and the
   * queue waits for that.
   */
  function answer(question: Question, groups: Edit['groups']) {
    if (latest.current.questions[0]?.id !== question.id) return
    update((now) => ({ questions: now.questions.slice(1) }))
    if (groups.length > 0) {
      enqueue({
        edit: { kind: 'category', groups, category: question.edit.category },
        answerTo: question.edit,
      })
    }
  }

  const saving = useMemo(() => rowsOf(state.jobs), [state.jobs])
  return { ...state, saving, submit, answer, dismiss, dismissSaved, verifyAgain, reset }
}

export type TransactionEdits = ReturnType<typeof useTransactionEdits>

/** A newer choice for a row wins over the waiting questions, on both of their sides. */
function withoutRows(questions: Question[], refs: Set<string>): Question[] {
  return questions
    .map((question) => ({
      ...question,
      edit: { ...question.edit, groups: question.edit.groups.filter(({ ref }) => !refs.has(ref)) },
      refs: question.refs.filter((ref) => !refs.has(ref)),
    }))
    .filter(({ edit, refs: others }) => edit.groups.length > 0 && others.length > 0)
}

function rowsOf(jobs: Job[]): Set<string> {
  return new Set(jobs.flatMap(({ edit }) => edit.groups.map(({ ref }) => ref)))
}

function without(jobs: Job[], done: Job[]): Job[] {
  return jobs.filter((job) => !done.includes(job))
}

function othersText({ groups }: Edit): string {
  return groups.length === 1
    ? 'O outro lançamento continua'
    : `Os outros ${transactionsText(groups.length)} continuam`
}

function notAsked({ edit, answerTo }: Job): string {
  const merchants = merchantsOf(edit.groups)
  if (edit.kind === 'tags' || answerTo || merchants.length === 0) return ''
  return ` Os outros lançamentos ${merchants.length === 1 ? `de ${merchants[0]}` : 'destes estabelecimentos'} não mudaram.`
}
