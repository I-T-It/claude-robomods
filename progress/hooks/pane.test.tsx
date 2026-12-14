import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  component: 'Pane',
  requestId: 'progress',
  props: { title: 'Progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** Answers every tool call as done, so the plugin's own `tool.call` hooks see a result. */
function host(on: On): void {
  on('tool.call', () => ({ result: 'ok' }) as never)
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the pane is empty until a task list is written`, async ($, on) => {
    host(on)

    const ui = await $.ui.mount({ plugin: 'progress', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /No tasks yet/ })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: a TodoWrite list shows done, current and next under main`, async ($, on) => {
    host(on)
    await $.tool.call({
      tool: 'TodoWrite',
      tool_use_id: 't1',
      todos: [
        { content: 'Read', status: 'completed', activeForm: 'Reading' },
        { content: 'Write', status: 'in_progress', activeForm: 'Writing' },
        { content: 'Ship', status: 'pending', activeForm: 'Shipping' },
      ],
    } as never)

    const ui = await $.ui.mount({ plugin: 'progress', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /● main/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /✓ Read/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /▸ Writing/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /○ Ship/ })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: the plugin's own tasks tool fills the pane too`, async ($, on) => {
    host(on)

    const answer = await $.tool.call({ tool: 'mcp__progress__tasks', tool_use_id: 't2', todos: [{ content: 'Plan', status: 'in_progress', activeForm: 'Planning' }] } as never)

    expect(JSON.stringify(answer)).toContain('Task list updated.')

    const ui = await $.ui.mount({ plugin: 'progress', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /▸ Planning/ })).toBeDefined()
    await ui.unmount()
  })
}
