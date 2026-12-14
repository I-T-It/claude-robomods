import { describe, expect, test } from 'claude-code/testing'

import { candidatesOf, isOwnDispatch, recordBrief, withoutInstructionBlocks } from './candidates'
import { normalizeText } from './instructions'

const RULE =
  'Tests run on the throwaway database the setup command prints, never the shared testing database. Never restart the shared container; tell the orchestrator instead. Kill a stopped run inside the container.'

const brief = (task: string): string => `Goal: ${task}\n\n${RULE}\n\nReport in 10 lines.`

describe('candidates', () => {
  test('a block in a second brief is a candidate once, with every agent type that got it', async () => {
    const first = recordBrief({}, brief('fix the login'), 'orch:worker', 1)

    expect(first.repeated).toEqual([])

    const second = recordBrief(first.seen, brief('add the panel'), 'general-purpose', 2)

    expect(second.repeated).toHaveLength(1)
    expect(second.repeated[0]?.count).toBe(2)
    expect(second.repeated[0]?.agentTypes).toEqual(['orch:worker', 'general-purpose'])

    const third = recordBrief(second.seen, brief('rename a column'), 'orch:worker', 3)

    expect(third.repeated).toEqual([])
    expect(candidatesOf(third.seen, [])[0]?.count).toBe(3)
  })

  test('whitespace and case do not make a block new; short task lines never count', async () => {
    const first = recordBrief({}, brief('one'), 'orch:worker', 1)
    const second = recordBrief(first.seen, `Goal: one\n\n${RULE.toUpperCase().replace(/ /g, '  ')}`, 'orch:worker', 2)

    expect(second.repeated).toHaveLength(1)
    expect(Object.keys(second.seen)).toHaveLength(1)
  })

  test('a block repeated inside one brief counts once', async () => {
    expect(recordBrief({}, `${RULE}\n\n${RULE}`, 'orch:worker', 1).repeated).toEqual([])
  })

  test('a dismissed block leaves the list', async () => {
    const { seen } = recordBrief(recordBrief({}, brief('a'), 'x', 1).seen, brief('b'), 'x', 2)
    const [candidate] = candidatesOf(seen, [])

    expect(candidate).toBeDefined()
    expect(candidatesOf(seen, [candidate?.hash ?? ''])).toEqual([])
  })
})

describe('instruction files', () => {
  const FILE = normalizeText(`# Project\n\n${RULE}\n\nAnother paragraph.`)

  test('a block that is text of an instruction file is not counted, however many briefs carry it', async () => {
    const first = recordBrief({}, brief('one'), 'orch:worker', 1, [FILE])
    const second = recordBrief(first.seen, brief('two'), 'orch:worker', 2, [FILE])

    expect(second.repeated).toEqual([])
    expect(candidatesOf(second.seen, [])).toEqual([])
    expect(Object.keys(second.seen)).toEqual([])
  })

  test('a block re-wrapped or cut into other paragraphs is still the file', async () => {
    const wrapped = RULE.replace(/\. /g, '.\n').replace(/ the /g, '\n  the ')
    const first = recordBrief({}, wrapped, 'orch:worker', 1, [FILE])
    const second = recordBrief(first.seen, wrapped, 'orch:worker', 2, [FILE])

    expect(second.repeated).toEqual([])
  })

  test('a block that only quotes part of the file with words of its own still counts', async () => {
    const own = `Because of the file: ${RULE} Also check the migrations twice before you run them on anything.`
    const first = recordBrief({}, own, 'orch:worker', 1, [FILE])
    const second = recordBrief(first.seen, own, 'orch:worker', 2, [FILE])

    expect(second.repeated).toHaveLength(1)
  })

  test('with no instruction files everything counts, as before', async () => {
    expect(recordBrief(recordBrief({}, brief('a'), 'x', 1, []).seen, brief('b'), 'x', 2, []).repeated).toHaveLength(1)
  })

  test('blocks counted before they were excluded are dropped by their excerpt', async () => {
    const { seen } = recordBrief(recordBrief({}, brief('a'), 'x', 1).seen, brief('b'), 'x', 2)

    expect(Object.keys(seen)).toHaveLength(1)
    expect(withoutInstructionBlocks(seen, [FILE])).toEqual({})
    expect(withoutInstructionBlocks(seen, [normalizeText('nothing alike')])).toEqual(seen)
    expect(withoutInstructionBlocks(seen, [])).toBe(seen)
  })
})

describe('own dispatch', () => {
  test('only a call the engine raised, the model\'s, is the orchestrator\'s', async () => {
    expect(isOwnDispatch({ plugin: 'engine' })).toBe(true)
    expect(isOwnDispatch({ plugin: 'walkthrough' })).toBe(false)
  })
})
