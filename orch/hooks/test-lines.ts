/** For the tests alone: a drawn pane as lines of plain text. */

import type { Mounted } from 'claude-code/testing'

type Drawn = { type: string; key?: string; props?: Record<string, unknown>; children?: unknown[] }

const isDrawn = (node: unknown): node is Drawn => typeof node === 'object' && node !== null && 'type' in node

const wordsOf = (node: unknown): string =>
  typeof node === 'string' ? node : Array.isArray(node) ? node.map(wordsOf).join('') : isDrawn(node) ? (node.type === 'Link' ? String(node.props?.label) : wordsOf(node.children ?? [])) : ''

/** What the panel draws, line by line as on a wide terminal: a button as `[ OK ]`, one without chrome as its text. */
function linesIn(node: unknown): string[] {
  if (Array.isArray(node)) {
    return node.flatMap(linesIn)
  }

  if (!isDrawn(node)) {
    return typeof node === 'string' ? [node] : []
  }

  const { type, props = {}, children = [] } = node

  if (type === 'Button') {
    const text = wordsOf(children) || String(props.label)

    return [props.plain === true ? text : `[ ${text} ]`]
  }

  if (type === 'Input') {
    return [`${String(props.label)}: <${String(props.value ?? '')}>`]
  }

  if (type !== 'Box') {
    return type === 'Code' ? String(props.source).split('\n') : [wordsOf(node)]
  }

  const parts = (props.flexDirection === 'column-reverse' ? children.toReversed() : children).map(linesIn).filter(lines => lines.length > 0)

  return props.flexDirection === 'row' ? [parts.map(([first]) => first).join(' '), ...parts.flatMap(([, ...rest]) => rest)] : parts.flat()
}

export const linesOf = async (ui: Pick<Mounted, 'drawn'>): Promise<string[]> => linesIn(await ui.drawn()).flatMap(line => line.split('\n')).map(line => line.replace(/\s+/g, ' ').trim())

const SECTION = /^[▾▸] (NEW|LIVE TESTING|FOR YOU|WORK|UP NEXT|ONLY YOU|SAVED FOR LATER|AGENT CANDIDATES)/

/** The titles of the panel's sections as they read, in the order drawn. */
export const titlesOf = async (ui: Pick<Mounted, 'drawn'>): Promise<string[]> => (await linesOf(ui)).filter(line => SECTION.test(line))

/** The lines under a section title of the panel, up to the next section or the bottom part; none when the section is not there, or folded. */
export async function under(ui: Pick<Mounted, 'drawn'>, title: string): Promise<string[]> {
  const lines = await linesOf(ui)
  const start = lines.findIndex(line => SECTION.exec(line)?.[1] === title)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(line => SECTION.test(line) || /^(─+$|(Write|On .*): <)/.test(line))

  return start === -1 ? [] : rest.slice(0, end === -1 ? undefined : end)
}
