import { atom, read } from 'claude-code'
import type { Elements, EngineInterface, RenderSurface } from 'claude-code'

import type { Hunk, Step, Stop, Tour, Walk } from '../types'
import { approve, finish, merge, sendFlags, sendText, setDraft, toggleComment } from './actions'
import { PANE } from './state'
import { cutStep, STEP_LINES } from './steps'
import { addFlag, answerTests, ask, cancel, clearFlags, closePeek, currentStop, expand, fullWalk, goTo, hide, next, openAt, openStop, pastTests, plainWalk, previous, restAtEnd, retry, showInIde, showMap, startFlag } from './walk'

const walkAtom = atom({ plugin: 'walkthrough', key: 'walk' } as const, null)

/** A hunk is shown this many lines deep until [more] is pressed. */
export const HUNK_LINES = 80
const HIDDEN_LISTED = 5
const COLOR = { accent: 'suggestion', warning: 'warning', error: 'error', success: 'success' } as const

/**
 * The first `limit` lines of a hunk, its `@@` header recounted so the cut still parses as a diff.
 * Whole when it fits.
 */
export function cutHunk(hunk: Hunk, limit: number): { source: string; isCut: boolean } {
  const [header = '', ...body] = hunk.text.split('\n')

  if (body.length <= limit) {
    return { source: hunk.text, isCut: false }
  }

  const kept = body.slice(0, limit)
  const old = kept.filter(line => line.startsWith(' ') || line.startsWith('-')).length
  const now = kept.filter(line => line.startsWith(' ') || line.startsWith('+')).length
  const context = header.replace(/^@@ [^@]* @@/, '')

  return { source: [`@@ -${hunk.oldStart},${old} +${hunk.newStart},${now} @@${context}`, ...kept].join('\n'), isCut: true }
}

/** `path:line` in a text as links the pane answers (the editor opens them), each pointing into the tour's checkout. */
export function linkify(text: string, root: string): string {
  return text.replace(/`?((?:[\w.@-]+\/)*[\w.@-]+\.[A-Za-z0-9]+):(\d+)`?/g, (_, path: string, line: string) => `[${path}:${line}](${hrefOf(root, path, Number(line))})`)
}

function hrefOf(root: string, path: string, line: number): string {
  return `file://${encodeURI(`${root}/${path}`)}#L${line}`
}

/** The path and line a pane link points at, relative to the tour's checkout. */
export function anchorOfHref(href: string, root: string): { path: string; line: number } | null {
  const match = /^file:\/\/(.+)#L(\d+)$/.exec(href)
  const full = match === null ? '' : decodeURI(match[1] ?? '')

  return match === null || !full.startsWith(`${root}/`) ? null : { path: full.slice(root.length + 1), line: Number(match[2]) }
}

/** The key a step is kept under in `walk.expanded` once [more] showed all of it. */
export function stepKeyOf(stop: Stop, index: number): string {
  return `${stop.id}#${index + 1}`
}

/** Where a step's lines are: `path:from-to`. */
export function placeOfStep(step: Step): string {
  return step.from === step.to ? `${step.path}:${step.from}` : `${step.path}:${step.from}-${step.to}`
}

function short(sha: string): string {
  return sha === 'worktree' ? 'working tree' : sha.slice(0, 7)
}

function hiddenLine(tour: Tour): string | null {
  const hidden = tour.files.filter(file => file.isHidden).map(file => file.path)

  if (hidden.length === 0) {
    return null
  }

  const listed = hidden.slice(0, HIDDEN_LISTED).join(', ')
  const more = hidden.length > HIDDEN_LISTED ? ` and ${hidden.length - HIDDEN_LISTED} more` : ''

  return `Not shown: ${hidden.length} generated, lock or binary file${hidden.length === 1 ? '' : 's'} (${listed}${more})`
}

/** The pane: one drawing per walk status. */
export async function renderPane($: EngineInterface, surface: RenderSurface, elements: Elements[RenderSurface]) {
  const { Box, Text, Button, Markdown, Code, Link } = elements
  // A surface without text input (the phone app) can walk but not ask or flag.
  const Input = surface !== 'mobile' && 'Input' in elements ? elements.Input : undefined
  const walk: Walk | null = await read($, walkAtom)
  const tour = walk?.tour

  if (walk === null) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text dimColor>No walkthrough open. /walkthrough &lt;PR, branch, a..b, sha, wip or session&gt; starts one.</Text>
        <Button key="close" label="Close" onPress={() => void hide($)} />
      </Box>
    )
  }

  const header = (
    <Text bold color={COLOR.accent} wrap="truncate-end">
      Walkthrough {tour?.label ?? walk.label}
      {tour === undefined ? '' : <Text dimColor> · {short(tour.deltaFrom ?? tour.base)}..{short(tour.head)}</Text>}
    </Text>
  )
  const errorLine = walk.error === undefined ? null : <Text color={COLOR.error}>{walk.error}</Text>
  const onLink = (link: { href: string }) => {
    const anchor = tour === undefined ? null : anchorOfHref(link.href, tour.checkoutRoot)

    if (anchor !== null) {
      void openAt($, anchor.path, anchor.line, surface)
    }
  }
  // The terminal prints a link's file:// target in full, so there `path:line` stays plain text, which the
  // terminal makes clickable itself. The other surfaces draw a link as its label and keep the editor link.
  const isTerminal = surface === 'terminal'
  const linked = (text: string) => (isTerminal || tour === undefined ? text : linkify(text, tour.checkoutRoot))
  const linkProps = isTerminal ? {} : { onLinkPress: onLink }

  if (walk.status === 'resolving' || walk.status === 'writing') {
    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text dimColor>{walk.status === 'resolving' ? `Reading ${walk.label}…` : 'Writing the tour (opus)…'}</Text>
        <Button key="cancel" label="Cancel" onPress={() => void cancel($)} />
      </Box>
    )
  }

  if (walk.status === 'failed' || tour === undefined) {
    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        {errorLine ?? <Text color={COLOR.error}>The walkthrough could not be written.</Text>}
        <Box flexDirection="row" columnGap={2}>
          <Button key="retry" label="Retry" variant="primary" autoFocus onPress={() => void retry($)} />
          {tour !== undefined && <Button key="plain" label="Plain walk" onPress={() => void plainWalk($)} />}
          <Button key="close" label="Close" onPress={() => void cancel($)} />
        </Box>
      </Box>
    )
  }

  if (walk.testsAsk !== undefined && (walk.status === 'overview' || walk.status === 'walking')) {
    const count = tour.stops.filter(one => one.kind === 'test').length
    const after = pastTests(tour.stops, walk.testsAsk, 1)
    const landing = tour.stops[after]

    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text bold>{`Walk through ${count === 1 ? 'the test stop' : `the ${count} test stops`}?`}</Text>
        <Text dimColor wrap="wrap">
          {landing === undefined ? 'Skip tests goes to the end of the walk.' : `Skip tests goes to stop ${after + 1}: ${landing.title}.`}
        </Text>
        <Box flexDirection="row" columnGap={2}>
          <Button key="tests-yes" label="Yes" hotkey="y" variant="primary" autoFocus onPress={() => void answerTests($, 'walk')} />
          <Button key="tests-skip" label="Skip tests" hotkey="s" onPress={() => void answerTests($, 'skip')} />
          <Button key="prev" label="Back" hotkey="p" plain onPress={() => void previous($)} />
        </Box>
      </Box>
    )
  }

  const hidden = hiddenLine(tour)

  if (walk.status === 'overview') {
    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text bold>{tour.title}</Text>
        {tour.deltaFrom !== undefined && (
          <Box flexDirection="row" columnGap={2}>
            <Text color={COLOR.warning}>Delta since {tour.deltaFrom.slice(0, 12)}: only what changed after your approval.</Text>
            <Button key="full" label="Full walk" onPress={() => void fullWalk($)} />
          </Box>
        )}
        {tour.note !== undefined && <Text dimColor>{tour.note}</Text>}
        {tour.isPlain && <Text dimColor>Plain walk: one stop per file, no explanations.</Text>}
        {tour.summary !== '' && <Markdown key="summary" text={linked(tour.summary)} {...linkProps} />}
        {tour.map.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Map</Text>
            {tour.map.map(entry => (
              <Text wrap="truncate-end">
                {'  '}
                {entry.path}
                <Text dimColor>: {entry.role}</Text>
              </Text>
            ))}
          </Box>
        )}
        <Text dimColor>
          {tour.stops.length} stop{tour.stops.length === 1 ? '' : 's'} · {tour.files.length} file{tour.files.length === 1 ? '' : 's'} changed
        </Text>
        {hidden !== null && <Text dimColor>{hidden}</Text>}
        {walk.reader !== undefined && <Text dimColor wrap="truncate-end">Also open in {walk.reader.ide}: {walk.reader.path}</Text>}
        {errorLine}
        <Box flexDirection="row" columnGap={2} marginTop={1}>
          <Button key="start" label={walk.visited.length > 0 ? 'Continue' : 'Start'} variant="primary" autoFocus onPress={() => void goTo($, walk.visited.length > 0 ? walk.index : 0)} />
          <Button key="ide" label="Open in IDE" hotkey="i" onPress={() => void showInIde($)} />
          <Button key="close" label="Close" onPress={() => void hide($)} />
        </Box>
      </Box>
    )
  }

  const stop = currentStop(walk)

  if (walk.status === 'walking' && stop !== undefined) {
    const qa = (walk.qa[stop.id] ?? []).slice(-2)
    const flags = walk.flags.filter(flag => flag.stopId === stop.id)
    const where = stop.anchors.map(anchor => {
      const place = `${anchor.path}:${anchor.line}`

      return { place, label: anchor.label === place ? '' : anchor.label, href: hrefOf(tour.checkoutRoot, anchor.path, anchor.line) }
    })

    const steps = stop.steps ?? []
    // With steps the code is shown step by step; only hunks with changes no step covers are shown whole below them.
    const rest = steps.length > 0 ? (stop.rest ?? []) : stop.hunkIds
    const hunkView = (id: string) => {
      const hunk = tour.hunks[id]

      if (hunk === undefined) {
        return null
      }

      const shown = walk.expanded.includes(id) ? { source: hunk.text, isCut: false } : cutHunk(hunk, HUNK_LINES)
      const left = hunk.text.split('\n').length - 1 - HUNK_LINES

      return (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>{hunk.path}</Text>
          <Code format="diff" path={hunk.path} source={shown.source} />
          {shown.isCut && <Button key={`more-${id}`} label={`more (${left} lines)`} plain dimColor onPress={() => void expand($, id)} />}
        </Box>
      )
    }

    const isLast = walk.index + 1 === tour.stops.length
    // The keys sit at the top of the stop, and the focus ring with them: the engine keeps the element holding
    // the ring in view, so a ring at the bottom of a long stop opens every stop scrolled down. The Prev and
    // Next at the bottom are for the pointer, and where the ring rests after something done down there (asking,
    // flagging, more, Hide), so that does not scroll the stop back up.
    const keys = (
      <Box flexDirection="row" columnGap={2}>
        <Button key="prev" label="Prev" hotkey="p" plain onPress={() => void previous($)} />
        <Button key="next" label={isLast ? 'End' : 'Next'} hotkey="n" plain autoFocus onPress={() => void next($)} />
        {Input !== undefined && <Button key="go-ask" label="Ask" hotkey="a" plain onPress={() => void $.ui.focus({ requestId: PANE, key: 'ask' }).catch(() => undefined)} />}
        {Input !== undefined && <Button key="go-flag" label="Flag" hotkey="f" plain onPress={() => void startFlag($)} />}
        <Button key="open" label="Open" hotkey="o" plain onPress={() => void openStop($, surface)} />
        <Button key="ide" label="IDE" hotkey="i" plain onPress={() => void showInIde($)} />
        <Button key="map" label="Map" hotkey="m" plain onPress={() => void showMap($)} />
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text bold wrap="wrap">
          Stop {walk.index + 1}/{tour.stops.length} · {stop.title} <Text dimColor>· {stop.kind}</Text>
        </Text>
        {keys}
        {stop.why !== '' && (
          <Text italic wrap="wrap">
            {stop.why}
          </Text>
        )}
        {stop.explanation !== '' && <Markdown key="explanation" text={linked(stop.explanation)} {...linkProps} />}
        {steps.map((step, at) => {
          const key = stepKeyOf(stop, at)
          const shown = walk.expanded.includes(key) ? { source: step.source ?? '', isCut: false, left: 0 } : cutStep(step, STEP_LINES)
          const place = placeOfStep(step)
          const body = (
            <Box flexDirection="column">
              <Markdown key={`step-${at + 1}`} text={`**${at + 1}.** ${linked(step.text)}`} {...linkProps} />
              {isTerminal ? (
                <Text dimColor wrap="truncate-end">
                  {place}
                </Text>
              ) : (
                <Markdown key={`place-${at + 1}`} text={`[${place}](${hrefOf(tour.checkoutRoot, step.path, step.from)})`} dimColor onLinkPress={onLink} />
              )}
              {step.isChanged === true ? (
                <Code format="diff" path={step.path} source={shown.source} />
              ) : (
                <Code path={step.path} startLine={step.from} source={shown.source} />
              )}
              {shown.isCut && <Button key={`more-${key}`} label={`more (${shown.left} lines)`} plain dimColor onPress={() => void expand($, key)} />}
            </Box>
          )

          // A card per step where the surface draws one well (the desktop app, the IDE's webview); in a terminal a
          // border costs two columns of code and a row above and below, so there the number leads the step alone.
          return isTerminal ? (
            <Box flexDirection="column" marginTop={1}>
              {body}
            </Box>
          ) : (
            <Box flexDirection="column" marginTop={1} paddingX={1} borderStyle="round" borderColor={step.isChanged === true ? COLOR.accent : 'subtle'}>
              {body}
            </Box>
          )
        })}
        {steps.length > 0 && rest.length > 0 && (
          <Text bold dimColor>
            Other changes at this stop
          </Text>
        )}
        {rest.map(id => hunkView(id))}
        {where.length > 0 && isTerminal && (
          <Box flexDirection="column" marginTop={1}>
            {steps.length > 0 && <Text dimColor>See also</Text>}
            {where.map(anchor => (
              <Text dimColor wrap="wrap">
                {anchor.place}
                {anchor.label === '' ? '' : `  ${anchor.label}`}
              </Text>
            ))}
          </Box>
        )}
        {where.length > 0 && !isTerminal && (
          <Markdown key="anchors" text={where.map(anchor => `- [${anchor.place}](${anchor.href})${anchor.label === '' ? '' : ` ${anchor.label}`}`).join('\n')} dimColor onLinkPress={onLink} />
        )}
        {stop.risks.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold color={COLOR.warning}>
              Look closer
            </Text>
            {stop.risks.map(risk => (
              <Text color={COLOR.warning} wrap="wrap">
                {'  '}• {risk}
              </Text>
            ))}
          </Box>
        )}
        {flags.map(flag => (
          <Text color={COLOR.warning} wrap="wrap">
            ⚑ {flag.text}
          </Text>
        ))}
        {qa.map(one => (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor wrap="wrap">
              Q: {one.q}
            </Text>
            <Markdown text={one.a} />
          </Box>
        ))}
        {walk.isAsking && <Text dimColor>Thinking…</Text>}
        {walk.link !== undefined && <Link href={walk.link.href} label={walk.link.label} />}
        {walk.peek !== undefined && (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>
              {walk.peek.path}:{walk.peek.line} at {short(tour.head)}
            </Text>
            <Code path={walk.peek.path} startLine={walk.peek.startLine} source={walk.peek.source} />
            <Button key="close-peek" label="Hide" plain dimColor onPress={() => void closePeek($)} />
          </Box>
        )}
        {errorLine}
        {Input === undefined ? (
          <Text dimColor>Ask and flag from a terminal or the desktop app.</Text>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            {walk.isFlagging === true && (
              <Input key="flag" label="Flag" placeholder="What is wrong here? Enter saves it" submitLabel="flag" autoFocus onSubmit={(value: string) => void addFlag($, value)} />
            )}
            <Input key="ask" label="Ask" placeholder="Ask about this stop" submitLabel="ask" onSubmit={(value: string) => void ask($, value)} />
          </Box>
        )}
        <Box flexDirection="row" columnGap={2}>
          <Button
            key="prev-end"
            label="Prev"
            plain
            onPress={() => {
              restAtEnd()
              void previous($)
            }}
          />
          <Button
            key="next-end"
            label={isLast ? 'End' : 'Next'}
            plain
            onPress={() => {
              restAtEnd()
              void next($)
            }}
          />
        </Box>
      </Box>
    )
  }

  // The end screen.
  const pr = tour.target.kind === 'pr' ? tour.target : null
  const isSending = walk.status === 'sending'
  const openFlags = walk.flags.length > 0
  const moved = pr !== null && walk.headNow !== undefined && walk.headNow !== tour.head
  const whatNow =
    Input === undefined ? (
      <Text dimColor>Say what should happen next from a terminal or the desktop app.</Text>
    ) : (
      <Input
        key="what-now"
        label="What should happen now?"
        placeholder={pr === null ? 'A task for this session' : 'Tell orch or this session what to do next'}
        submitLabel="send"
        onInput={(value: string) => setDraft(value)}
        onSubmit={(value: string) => void sendText($, value)}
      />
    )

  let actions

  if (isSending) {
    actions = <Text dimColor>Working on it…</Text>
  } else if (pr !== null && pr.state !== 'OPEN') {
    actions = (
      <Box flexDirection="column">
        <Text dimColor>#{pr.number} is {pr.state.toLowerCase()}: nothing to approve or merge.</Text>
        <Button key="close" label="Close" autoFocus onPress={() => void finish($)} />
      </Box>
    )
  } else if (pr !== null && openFlags && walk.isFlagsSent !== true) {
    actions = (
      <Box flexDirection="column">
        {whatNow}
        <Box flexDirection="row" columnGap={2}>
          <Button key="send-flags" label="Send flags" variant="primary" autoFocus onPress={() => void sendFlags($)} />
          <Button key="clear-flags" label="Clear flags" onPress={() => void clearFlags($)} />
          <Button key="close" label="Close" onPress={() => void finish($)} />
        </Box>
      </Box>
    )
  } else if (pr !== null && openFlags) {
    actions = (
      <Box flexDirection="column">
        {whatNow}
        <Box flexDirection="row" columnGap={2}>
          <Button key="clear-flags" label="Clear flags" onPress={() => void clearFlags($)} />
          <Button key="close" label="Close" autoFocus onPress={() => void finish($)} />
        </Box>
      </Box>
    )
  } else if (pr !== null) {
    actions = (
      <Box flexDirection="column">
        {whatNow}
        <Button
          key="comment"
          label={`${walk.isCommenting === true ? '[x]' : '[ ]'} Post "Personal code check" comment on GitHub`}
          hotkey="c"
          plain
          onPress={() => void toggleComment($)}
        />
        <Box flexDirection="row" columnGap={2}>
          {pr.isDraft ? (
            <Text dimColor>Merge: still to test</Text>
          ) : (
            <Button key="merge" label="Merge" variant="primary" autoFocus onPress={() => void merge($)} />
          )}
          <Button key="approve" label="Approve" onPress={() => void approve($)} />
          <Button key="close" label="Close" onPress={() => void finish($)} />
        </Box>
      </Box>
    )
  } else {
    actions = (
      <Box flexDirection="column">
        {openFlags && walk.isFlagsSent !== true && <Button key="send-flags" label="Send flags" variant="primary" onPress={() => void sendFlags($)} />}
        {whatNow}
        <Button key="done" label="Done" autoFocus onPress={() => void finish($)} />
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {header}
      <Text bold>End of the walk · {tour.title}</Text>
      <Text>
        {walk.visited.length} of {tour.stops.length} stop{tour.stops.length === 1 ? '' : 's'} seen
      </Text>
      {walk.flags.length > 0 && <Text bold color={COLOR.warning}>Flags{walk.isFlagsSent === true ? ' (sent)' : ''}</Text>}
      {walk.flags.map(flag => (
        <Text color={COLOR.warning} wrap="wrap">
          {'  '}
          {tour.stops.find(one => one.id === flag.stopId)?.title ?? flag.stopId}: {flag.text}
        </Text>
      ))}
      {moved && <Text color={COLOR.warning}>PR moved since you started (new head {walk.headNow?.slice(0, 7)})</Text>}
      {hidden !== null && <Text dimColor>{hidden}</Text>}
      {walk.outcome !== undefined && <Text color={COLOR.success}>{walk.outcome}</Text>}
      {errorLine}
      <Box flexDirection="row" columnGap={2}>
        <Button key="prev" label="Back" hotkey="p" plain onPress={() => void previous($)} />
        <Button key="map" label="Map" hotkey="m" plain onPress={() => void showMap($)} />
      </Box>
      {actions}
    </Box>
  )
}
