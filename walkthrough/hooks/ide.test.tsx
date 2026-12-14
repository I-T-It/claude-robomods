import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, RenderSurface } from 'claude-code'

import { guideAnswer, host, PANE_PROPS, SURFACES, tourOf, walkCommand } from './fixtures'
import { uniqueTextAt } from './ide'
import { readerPathOf, readerText, relativeTo } from './reader'

/** The guide's answer with steps: the route walked line by line, the controller without steps. */
const STEP_REPLY = JSON.stringify({
  title: 'Foo route',
  summary: 'Adds the /foo route.',
  map: [{ path: 'routes/web.php', role: 'routes' }],
  stops: [
    {
      title: 'The route',
      kind: 'entry',
      why: 'Where a request enters.',
      steps: [
        { path: 'routes/web.php', from: 1, to: 1, text: 'First it opens a PHP file.' },
        { path: 'routes/web.php', from: 2, to: 2, text: 'Now it sends `/foo` to the controller.' },
      ],
      explanation: '',
      anchors: [],
      hunkIds: ['H3'],
      risks: [],
    },
    { title: 'The controller', kind: 'flow', why: 'Handles the request.', explanation: 'See app/Http/Foo.php:10.', anchors: [], hunkIds: ['H1', 'H2'], risks: [] },
  ],
})

type Call = { server: string; tool: string; args: Record<string, unknown> }

/** A connected IDE: the tools the session lists, and every MCP call the plugin makes. */
function ide(on: On, tools: string[]): Call[] {
  const calls: Call[] = []

  on('tool.list', () => ({ value: tools.map(name => ({ name, description: '', mcp: true })) }))
  on('mcp.call', ($, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })

    return { value: { content: [], isError: false } }
  })

  return calls
}

async function walked<S extends RenderSurface>($: Engine, surface: S, target = '12') {
  await $.command.run(walkCommand(target))
  await $.turn.complete(guideAnswer(STEP_REPLY))

  return $.ui.mount({ plugin: 'walkthrough', surface, ...PANE_PROPS })
}

for (const surface of SURFACES) {
  test(`${surface}: a stop with steps shows each sentence above its own lines`, async ($, on) => {
    host(on)
    const ui = await walked($, surface)

    await ui.press({ key: 'start' })

    expect(await ui.find({ type: 'Markdown', text: /\*\*1\.\*\* First it opens a PHP file\./ })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /\*\*2\.\*\* Now it sends/ })).toBeDefined()

    const codes = await ui.findAll({ type: 'Code' })

    expect(codes.map(code => code.props.source)).toEqual(['@@ -0,0 +1,1 @@\n+<?php', "@@ -0,0 +2,1 @@\n+Route::get('/foo', Foo::class);"])

    const cards = (await ui.findAll({ type: 'Box' })).filter(box => box.props.borderStyle === 'round')

    expect(cards).toHaveLength(surface === 'terminal' ? 0 : 2)

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Markdown', text: /See \[?app\/Http\/Foo\.php:10/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Code' })).toHaveLength(2)
    await ui.unmount()
  })
}

describe('reader', () => {
  test("the IDE document sits apart from the maps, and links into the tour's checkout", () => {
    const tour = tourOf()
    const path = readerPathOf(tour)

    expect(path).toMatch(/^\/repo\/\.ai\/walkthroughs\/read\/12-[0-9a-f]{8}\.md$/)
    expect(relativeTo('/repo/.ai/walkthroughs/read', '/repo/app/Foo.php')).toBe('../../../app/Foo.php')

    const text = readerText(tour, path)

    expect(text).toContain('# Foo route')
    expect(text).toContain('## 1. The route')
    expect(text).toContain('[route](../../../routes/web.php#L2)')
    expect(text).toContain('> **Look closer**\n> - No auth middleware')
    expect(text).toContain("```diff\n@@ -0,0 +1,2 @@\n+<?php\n+Route::get('/foo', Foo::class);\n```")
  })

  test('steps are numbered sentences, each with its own fenced lines', () => {
    const tour = tourOf()
    const stop = tour.stops[0]

    if (stop === undefined) {
      throw new Error('no stop')
    }

    const steps = [
      { path: 'routes/web.php', from: 1, to: 1, text: 'First.', source: '<?php', isChanged: false },
      { path: 'routes/web.php', from: 2, to: 2, text: 'Then.', source: '@@ -0,0 +2,1 @@\n+x', isChanged: true },
    ]
    const text = readerText({ ...tour, stops: [{ ...stop, steps, rest: [] }] }, readerPathOf(tour))

    expect(text).toContain('**1.** First. · [routes/web.php:1](../../../routes/web.php#L1)\n\n```php\n<?php\n```')
    expect(text).toContain('**2.** Then.')
    expect(text).toContain('```diff\n@@ -0,0 +2,1 @@\n+x\n```')
  })

  test('the text selected to put a line in view is the shortest run of lines found once', () => {
    expect(uniqueTextAt('a\nx\nb\nx\nc', 2)).toBe('x\nb')
    expect(uniqueTextAt('a\nb', 2)).toBe('b')
    expect(uniqueTextAt('a\n\n', 2)).toBeUndefined()
  })
})

test("with Claude Code's IDE connection, the tour opens in the IDE and follows the walk", async ($, on) => {
  const { files } = host(on)
  const calls = ide(on, ['mcp__ide__getDiagnostics'])
  const ui = await walked($, 'terminal')
  const reader = Object.keys(files).find(path => path.includes('/.ai/walkthroughs/read/'))

  expect(reader).toBeDefined()
  expect(files[reader ?? '']).toContain('**1.** First it opens a PHP file.')
  expect(calls[0]).toEqual({ server: 'ide', tool: 'openFile', args: { filePath: reader, preview: false, selectToEndOfLine: false, makeFrontmost: false } })
  expect(await ui.find({ type: 'Text', text: /Also open in the IDE/ })).toBeDefined()

  await ui.press({ key: 'start' })

  expect(calls[1]?.args).toMatchObject({ filePath: reader, startText: '## 1. The route', makeFrontmost: false })
  await ui.unmount()
})

test("with an IDE's own MCP server, the tour and Open go there", async ($, on) => {
  const { files, ran } = host(on)
  const calls = ide(on, ['mcp__phpstorm__open_file_in_editor'])

  files['/repo/routes/web.php'] = "<?php\nRoute::get('/foo', Foo::class);\n"

  const ui = await walked($, 'terminal', 'wip')

  expect(calls[0]?.server).toBe('phpstorm')
  expect(calls[0]?.tool).toBe('open_file_in_editor')
  expect(calls[0]?.args.filePath).toMatch(/^\.ai\/walkthroughs\/read\/wip-[0-9a-f]{8}\.md$/)
  expect(calls[0]?.args.projectPath).toBe('/repo')
  expect(await ui.find({ type: 'Text', text: /Also open in PhpStorm/ })).toBeDefined()

  await ui.press({ key: 'start' })
  await ui.press({ key: 'open' })

  expect(calls.at(-1)?.args).toEqual({ filePath: 'routes/web.php', projectPath: '/repo' })
  expect(ran.some(command => command.startsWith('code '))).toBe(false)
  await ui.unmount()
})

test('with no IDE connected nothing opens by itself; Open in IDE starts an editor command', async ($, on) => {
  const { files, argvs } = host(on)
  const ui = await walked($, 'terminal')

  expect(Object.keys(files).some(path => path.includes('/read/'))).toBe(false)

  await ui.press({ key: 'ide' })

  const reader = Object.keys(files).find(path => path.includes('/read/'))

  expect(argvs.at(-1)).toEqual(['code', '-g', `${reader}:1`])
  expect(await ui.find({ type: 'Text', text: /Also open in code/ })).toBeDefined()
  await ui.unmount()
})
