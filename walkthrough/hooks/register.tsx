import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { placeOf, run } from './git'
import { loadWalked } from './state'
import { commentCommand } from './actions'
import { parseSetting, parseSpec, splitNotes } from './target'
import { GUIDE_TYPE } from './tour'
import { renderPane } from './view'
import { armTimeout, audienceCommand, onGuideAnswer, openPane, startWalk, WRITING_LIMIT_MS } from './walk'

const walkAtom = atom({ plugin: 'walkthrough', key: 'walk' } as const, null)
const walkedAtom = atom({ plugin: 'walkthrough', key: 'walked' } as const, {})
const sessionAtom = atom({ plugin: 'walkthrough', key: 'session' } as const, { root: null, startHead: null, files: [] })

/** The tools whose edits `/walkthrough session` walks, and where each names its file. */
const EDIT_TOOLS: Record<string, string> = { Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' }

/** HEAD of the session's checkout, once per session: a reload or a second start keeps the first. */
async function recordStartHead($: EngineInterface): Promise<void> {
  if ((await read($, sessionAtom)).startHead !== null) {
    return
  }

  const place = await placeOf($)

  if (place === null) {
    return
  }

  const head = await run($, ['git', 'rev-parse', 'HEAD'], place.checkoutRoot)

  if (head.ok && head.stdout.trim() !== '') {
    await update($, sessionAtom, session => (session.startHead !== null ? session : { ...session, root: place.checkoutRoot, startHead: head.stdout.trim() }))
  }
}

/** A file the main loop edited inside the session's checkout. */
async function recordEdit($: EngineInterface, path: string): Promise<void> {
  const { root } = await read($, sessionAtom)

  if (root !== null && path.startsWith(`${root}/`)) {
    await update($, sessionAtom, session => (session.files.includes(path) ? session : { ...session, files: [...session.files, path] }))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)

    await $.command.register({
      name: 'walkthrough',
      description: 'Guided code check of a PR, branch, range, commit, uncommitted work or this session\'s edits, stop by stop',
      argumentHint: '[#pr | branch | a..b | sha | wip | session] [- notes for the tour] | comment on|off|status | audience [text|off]',
    })
    await recordStartHead($)
    const marks = await loadWalked($)
    await update($, walkedAtom, all => ({ ...marks, ...all }))

    // A reload drops the module's timers and running calls: the guide's deadline is set again for what
    // is left of its time, and a question or action cut short no longer shows as running.
    const walk = await read($, walkAtom)

    if (walk?.status === 'writing' && walk.agentId !== undefined) {
      armTimeout($, walk.agentId, (walk.writingSince ?? 0) + WRITING_LIMIT_MS - (await $.clock.now()))
    }

    if (walk !== null && (walk.isAsking || walk.status === 'sending')) {
      await update($, walkAtom, one => (one === null ? null : { ...one, isAsking: false, status: one.status === 'sending' ? 'end' : one.status }))
    }

    return result
  })

  on('command.run', { command: 'walkthrough' }, async ($, e) => {
    const audience = /^\s*audience(?:\s+([\s\S]*))?$/i.exec(e.args)

    if (audience !== null) {
      return { text: await audienceCommand($, (audience[1] ?? '').trim()) }
    }

    const setting = parseSetting(e.args)

    if (setting !== null) {
      return { text: 'error' in setting ? setting.error : await commentCommand($, setting.comment) }
    }

    // The first word is the target; whatever follows it is for the tour writer.
    const { target, notes } = splitNotes(e.args)
    const spec = parseSpec(target)

    if ('error' in spec) {
      return { text: spec.error }
    }

    const walk = await read($, walkAtom)

    // `/walkthrough` with a walk open shows it again; a target starts (or resumes) that one.
    if (spec.kind === 'default' && walk !== null) {
      const label = walk.tour?.label ?? walk.label

      await openPane($, label)

      return { text: `Back to the walkthrough of ${label}.` }
    }

    return { text: await startWalk($, spec, notes === '' ? {} : { notes }) }
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    const field = EDIT_TOOLS[String(e.tool)]

    if (field === undefined || e.agentId !== undefined || result.deny !== undefined || result.isError === true) {
      return result
    }

    const path = (e as unknown as Record<string, unknown>)[field]

    if (typeof path === 'string') {
      try {
        await recordEdit($, path)
      } catch {
        // Recording an edit is a nicety; the tool's answer goes back untouched.
      }
    }

    return result
  }).catch(($, e, next) => next(e))

  // The guide is the mod's own: the model never sees it, the mod's spawn still runs it.
  on('agent.offer', ($, e, next) => (e.agent === GUIDE_TYPE ? { isOffered: false } : next(e))).catch(($, e, next) =>
    next.called || e.agent !== GUIDE_TYPE ? next(e) : { isOffered: false },
  )

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId !== undefined) {
      const walk = await read($, walkAtom)

      if (walk?.agentId === e.agentId) {
        await onGuideAnswer($, e.agentId, e.answer, e.reason === 'answer')
      }
    }

    return result
  })

  on('ui.render', { component: 'Pane', requestId: 'walkthrough' }, async ($, e) => renderPane($, e.surface, $.ui.resolve(e)))
}
