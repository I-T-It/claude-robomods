import type { Hunk, Stop, Tour } from '../types'
import { hashOf } from './git'
import { mapFolderOf } from './map'

/** Where a tour's IDE document goes: a folder of its own, so pop-quiz, which reads the newest map in the folder above, never takes it for a map. */
export function readerFolderOf(repoRoot: string): string {
  return `${mapFolderOf(repoRoot)}/read`
}

export function readerPathOf(tour: Tour): string {
  const name = tour.label.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'tour'

  return `${readerFolderOf(tour.repoRoot)}/${name}-${hashOf(tour.key)}.md`
}

/** `to` written relative to the folder `from`, as a markdown link needs it. */
export function relativeTo(from: string, to: string): string {
  const a = from.split('/').filter(part => part !== '')
  const b = to.split('/').filter(part => part !== '')
  let same = 0

  while (same < a.length && same < b.length && a[same] === b[same]) {
    same += 1
  }

  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/')
}

const LANGUAGES: Record<string, string> = { ts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', py: 'python', rb: 'ruby', rs: 'rust', kt: 'kotlin', yml: 'yaml', md: 'markdown', sh: 'bash' }

/** The fence language of a path: `blade` for a Blade template, else its extension. */
export function languageOf(path: string): string {
  if (path.endsWith('.blade.php')) {
    return 'blade'
  }

  const extension = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

  return LANGUAGES[extension] ?? extension
}

/** A fenced block whose fence is longer than any run of backticks in the code. */
function fence(language: string, code: string): string[] {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map(run => run.length))
  const mark = '`'.repeat(longest + 1)

  return [`${mark}${language}`, code, mark]
}

/** The heading of stop `index`: the reader's IDE is sent to it by this text as the walk moves on. */
export function stopHeading(stop: Stop, index: number): string {
  return `## ${index + 1}. ${stop.title}`
}

function short(sha: string): string {
  return sha === 'worktree' ? 'working tree' : sha.slice(0, 7)
}

function hunkBlock(hunk: Hunk | undefined): string[] {
  return hunk === undefined ? [] : [`\`${hunk.path}\``, '', ...fence('diff', hunk.text), '']
}

/**
 * The whole tour as one markdown document for an IDE to show: the overview, then each stop as a section with its
 * steps, each sentence above its own lines. Links point into the tour's checkout, with `#L<line>` for editors
 * that read it.
 */
export function readerText(tour: Tour, path: string): string {
  const folder = path.slice(0, path.lastIndexOf('/'))
  const link = (file: string, line?: number) => `${relativeTo(folder, `${tour.checkoutRoot}/${file}`).replace(/ /g, '%20')}${line === undefined ? '' : `#L${line}`}`
  const files = tour.files.filter(one => !one.isHidden).length
  const lines: string[] = [
    `# ${tour.title || tour.label}`,
    '',
    `**Walkthrough ${tour.label}** · ${short(tour.deltaFrom ?? tour.base)}..${short(tour.head)} · ${tour.stops.length} stop${tour.stops.length === 1 ? '' : 's'} · ${files} file${files === 1 ? '' : 's'} changed`,
    '',
  ]

  if (tour.deltaFrom !== undefined) {
    lines.push(`> Delta walk: only what changed after your approval at \`${tour.deltaFrom.slice(0, 12)}\`.`, '')
  }

  if (tour.summary !== '') {
    lines.push(...tour.summary.split('\n').map(line => `> ${line}`), '')
  }

  if (tour.map.length > 0) {
    lines.push('| File | Its part in this change |', '| --- | --- |', ...tour.map.map(entry => `| [\`${entry.path}\`](${link(entry.path)}) | ${entry.role.replace(/\|/g, '\\|')} |`), '')
  }

  lines.push('## Stops', '', ...tour.stops.map((stop, index) => `${index + 1}. ${stop.title} · _${stop.kind}_`), '')

  tour.stops.forEach((stop, index) => {
    lines.push('---', '', stopHeading(stop, index), '', `_${stop.kind}_${stop.why === '' ? '' : ` · ${stop.why}`}`, '')

    const steps = stop.steps ?? []

    if (steps.length > 0) {
      steps.forEach((step, at) => {
        lines.push(`**${at + 1}.** ${step.text} · [${step.path}:${step.from}](${link(step.path, step.from)})`, '')

        if (step.source !== undefined) {
          lines.push(...fence(step.isChanged === true ? 'diff' : languageOf(step.path), step.source), '')
        }
      })

      if ((stop.rest ?? []).length > 0) {
        lines.push('**Other changes here**', '', ...(stop.rest ?? []).flatMap(id => hunkBlock(tour.hunks[id])))
      }
    } else {
      if (stop.explanation !== '') {
        lines.push(stop.explanation, '')
      }

      lines.push(...stop.hunkIds.flatMap(id => hunkBlock(tour.hunks[id])))
    }

    if (stop.anchors.length > 0) {
      lines.push(`See also: ${stop.anchors.map(anchor => `[${anchor.label}](${link(anchor.path, anchor.line)})`).join(' · ')}`, '')
    }

    if (stop.risks.length > 0) {
      lines.push('> **Look closer**', ...stop.risks.map(risk => `> - ${risk}`), '')
    }
  })

  return `${lines.join('\n').trimEnd()}\n`
}
