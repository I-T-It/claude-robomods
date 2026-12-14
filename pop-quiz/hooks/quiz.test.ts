import { describe, expect, test } from 'claude-code/testing'

import {
  generatorPrompt,
  graderPrompt,
  ignoreQuestion,
  isDue,
  isIgnored,
  isQuizzable,
  newestRecentMap,
  parseMapStops,
  parseQuestion,
  parseVerdict,
  pickFile,
  pickWalkthroughStop,
  questionKey,
  skipNotes,
  walkthroughNotes,
  withoutIgnored,
} from './quiz'

const sequence = (...values: number[]) => {
  let index = 0

  return () => values[index++ % values.length] ?? 0
}

const DAY = 24 * 60 * 60 * 1000

/** A map file as the walkthrough mod writes it: stops, a delta walk with its own stops, flags and questions. */
const MAP = [
  '# Walkthrough: Foo route',
  'Target: #12 · base aaaaaaa · head bbbbbbb · 2026-10-15',
  '## Summary',
  'Adds the /foo route.',
  '## Map',
  '- `routes/web.php`: routes',
  '## Stops',
  '### 1. The route',
  'Where: routes/web.php:2, app/Http/Foo.php:10',
  'Why: Where a request enters.',
  'See routes/web.php:2.',
  '```php',
  '## not a heading',
  '### 9. not a stop',
  '```',
  '### 2. Also changed',
  'Where: app/Http/Foo.php:10, app/Http/Foo.php:41',
  'Why: Changes the tour did not cover.',
  '## Flags',
  '- The route (routes/web.php:2): missing auth',
  '## Questions',
  '- Q: Where is it called? (stop 1, The route)',
  '  A: From routes/web.php:2.',
  '## Walk 2026-10-16 (delta bbbbbbb..ccccccc)',
  'Auth added.',
  '### 1. The guard',
  'Where: app/Http/Guard.php:7',
  'Why: Closes the open route.',
  '## Flags (delta bbbbbbb..ccccccc)',
  '- The guard (app/Http/Guard.php:7): fine',
  '',
].join('\n')

describe('quiz', () => {
  test('only application source is asked about', async () => {
    expect(isQuizzable('app/Actions/Petition/PetitionCreateAction.php')).toBe(true)
    expect(isQuizzable('resources/js/app.ts')).toBe(true)
    expect(isQuizzable('tests/Feature/PetitionTest.php')).toBe(false)
    expect(isQuizzable('vendor/laravel/framework/src/Foo.php')).toBe(false)
    expect(isQuizzable('database/migrations/2024_01_01_create_petitions.php')).toBe(false)
    expect(isQuizzable('types/index.d.ts')).toBe(false)
    expect(isQuizzable('README.md')).toBe(false)
  })

  test('recent files are favoured, and any file comes round otherwise', async () => {
    const tracked = ['app/A.php', 'app/B.php', 'app/C.php', 'tests/T.php']

    expect(pickFile(tracked, ['app/C.php', 'tests/T.php'], sequence(0.1, 0.5))).toBe('app/C.php')
    expect(pickFile(tracked, ['app/C.php'], sequence(0.9, 0.0))).toBe('app/A.php')
    expect(pickFile(tracked, [], sequence(0.99))).toBe('app/C.php')
    expect(pickFile(['README.md'], [], Math.random)).toBeUndefined()
  })

  test('replies are read through prose and fences', async () => {
    const question = parseQuestion(
      'Here you go:\n```json\n{"topic": "Petition creation", "question": "What does PetitionCreateAction do?", "answer": "Creates a petition with terms in one transaction.", "explanation": "…"}\n```',
      'app/Actions/Petition/PetitionCreateAction.php',
      'ctx',
    )

    expect(question?.topic).toBe('Petition creation')
    expect(question?.file).toBe('app/Actions/Petition/PetitionCreateAction.php')
    expect(parseQuestion('{"question": ""}', 'f', 'c')).toBeNull()
    expect(parseVerdict('{"verdict": "wrong", "feedback": "Close, but…"}')).toEqual({ isCorrect: false, feedback: 'Close, but…' })
    expect(parseVerdict('{"verdict": "maybe"}')).toBeNull()
  })

  test('the grader sees every earlier try, so its coaching builds on them', async () => {
    const prompt = graderPrompt(
      { topic: 't', question: 'Q?', answer: 'A.', explanation: 'E.', file: 'f', context: 'CODE' },
      [{ answer: 'first guess', isCorrect: false, feedback: 'not quite' }],
      'second guess',
    )

    expect(prompt).toContain('Try 1: first guess\nYour feedback: not quite')
    expect(prompt).toContain('Try 2, to grade now: second guess')
    expect(prompt).toContain('CODE')
  })

  test('a quiz is due only after the gap, and then by chance', async () => {
    expect(isDue(0, 1_000, 5_000, 1, Math.random)).toBe(false)
    expect(isDue(0, 6_000, 5_000, 0.35, () => 0.2)).toBe(true)
    expect(isDue(0, 6_000, 5_000, 0.35, () => 0.5)).toBe(false)
  })
})

describe('walkthrough stops', () => {
  test('stops are read with their places and reasons, delta walks included', async () => {
    const stops = parseMapStops(MAP)

    expect(stops.map(stop => stop.title)).toEqual(['The route', 'Also changed', 'The guard'])
    expect(stops[0]).toMatchObject({
      file: 'routes/web.php',
      where: ['routes/web.php:2', 'app/Http/Foo.php:10'],
      why: 'Where a request enters.',
    })
    expect(stops[0]?.text).toContain('See routes/web.php:2.')
    expect(stops[0]?.text).toContain('### 9. not a stop')
    expect(stops[0]?.text).not.toContain('Also changed')
    expect(stops[1]?.text).not.toContain('missing auth')
    expect(stops[2]).toMatchObject({ file: 'app/Http/Guard.php', why: 'Closes the open route.' })
  })

  test('text that is no map gives no stops, and a stop with no safe place has no file', async () => {
    expect(parseMapStops('')).toEqual([])
    expect(parseMapStops('# Notes\n## Stops\nnothing here')).toEqual([])
    expect(parseMapStops('### 1. Odd\nWhere: \nWhy: x')[0]?.file).toBe('')
    expect(parseMapStops('### 1. Out\nWhere: ../../etc/passwd:1\nWhy: x')[0]?.file).toBe('')
    expect(parseMapStops('### 1. Out\nWhere: /etc/passwd:1\nWhy: x')[0]?.file).toBe('')
  })

  test('a stop is picked at random, skipping ones with no file', async () => {
    const stops = parseMapStops(`${MAP}### 4. Nowhere\nWhere: \nWhy: x\n`)

    expect(pickWalkthroughStop(stops, () => 0)?.title).toBe('The route')
    expect(pickWalkthroughStop(stops, () => 0.99)?.title).toBe('The guard')
    expect(pickWalkthroughStop([], Math.random)).toBeUndefined()
    expect(pickWalkthroughStop(parseMapStops('### 1. Nowhere\nWhere: \nWhy: x'), Math.random)).toBeUndefined()
  })

  test('the newest map file younger than 14 days is the one used', async () => {
    const now = 100 * DAY
    const file = (name: string, age: number) => ({ name, kind: 'file' as const, size: 1, mtimeMs: now - age, isLink: false })

    expect(newestRecentMap([file('old.md', 20 * DAY), file('pr-3.md', 9 * DAY), file('pr-4.md', 2 * DAY)], now)).toBe('pr-4.md')
    expect(newestRecentMap([file('old.md', 20 * DAY), file('older.md', 30 * DAY)], now)).toBeUndefined()
    expect(newestRecentMap([file('pr-3.md', 14 * DAY)], now)).toBeUndefined()
    expect(newestRecentMap([file('.gitignore', DAY), file('notes.txt', DAY), { ...file('dir.md', DAY), kind: 'dir' as const }], now)).toBeUndefined()
    expect(newestRecentMap([], now)).toBeUndefined()
  })

  test('the generator is told to ask about the stop, ahead of the project notes and the file', async () => {
    const [stop] = parseMapStops(MAP)
    const prompt = generatorPrompt('File: x', 'Project: Foo.', walkthroughNotes(stop!))

    expect(prompt).toContain('Walkthrough stop')
    expect(prompt).toContain('Where: routes/web.php:2, app/Http/Foo.php:10')
    expect(prompt.indexOf('The route')).toBeLessThan(prompt.indexOf('Project: Foo.'))
    expect(prompt.indexOf('Project: Foo.')).toBeLessThan(prompt.indexOf('File: x'))
    expect(generatorPrompt('File: x', '')).toBe('File: x')
  })
})

describe('not important', () => {
  const FILE = 'app/Actions/Petition/PetitionCreateAction.php'

  test('a question is keyed by its words, not by case, punctuation or spacing', async () => {
    expect(questionKey('What does  PetitionCreateAction do?')).toBe('what does petitioncreateaction do')
    expect(questionKey('what does PetitionCreateAction do')).toBe(questionKey('What does PetitionCreateAction do?\n'))
    expect(questionKey('What does PetitionUpdateAction do?')).not.toBe(questionKey('What does PetitionCreateAction do?'))
    expect(questionKey('Wat doet de PetitionCreateAction?')).toBe('wat doet de petitioncreateaction')
  })

  test('a question marked not important is remembered once, with its file', async () => {
    const once = ignoreQuestion([], { question: 'What does PetitionCreateAction do?', file: FILE })

    expect(once).toEqual([{ key: 'what does petitioncreateaction do', file: FILE, question: 'What does PetitionCreateAction do?' }])
    expect(ignoreQuestion(once, { question: 'what does petitioncreateaction do', file: FILE })).toEqual(once)
    expect(ignoreQuestion(once, { question: 'Which table holds terms?', file: FILE })).toHaveLength(2)
  })

  test('an ignored question is recognised, and is dropped from the questions that may come back', async () => {
    const ignored = ignoreQuestion([], { question: 'What does PetitionCreateAction do?', file: FILE })
    const missed = [
      { topic: 't', question: 'WHAT does PetitionCreateAction do', answer: 'a', explanation: 'e', file: FILE },
      { topic: 't', question: 'Which table holds terms?', answer: 'a', explanation: 'e', file: FILE },
    ]

    expect(isIgnored({ question: 'What does PetitionCreateAction do?' }, ignored)).toBe(true)
    expect(isIgnored({ question: 'Which table holds terms?' }, ignored)).toBe(false)
    expect(isIgnored({ question: 'Anything' }, [])).toBe(false)
    expect(withoutIgnored(missed, ignored).map(one => one.question)).toEqual(['Which table holds terms?'])
    expect(withoutIgnored(missed, [])).toEqual(missed)
  })

  test('the generator is told which questions about the file to leave out, and only those', async () => {
    const ignored = [
      ...ignoreQuestion([], { question: 'What does PetitionCreateAction do?', file: FILE }),
      ...ignoreQuestion([], { question: 'How is a mail sent?', file: 'app/Mail/Sender.php' }),
    ]
    const notes = skipNotes(FILE, ignored)

    expect(notes).toContain('not important')
    expect(notes).toContain('- What does PetitionCreateAction do?')
    expect(notes).not.toContain('How is a mail sent?')
    expect(skipNotes('app/Other.php', ignored)).toBe('')
    expect(skipNotes(FILE, [])).toBe('')

    const prompt = generatorPrompt('File: x', 'Project: Foo.', '', notes)

    expect(prompt.indexOf('What does PetitionCreateAction do?')).toBeLessThan(prompt.indexOf('Project: Foo.'))
    expect(generatorPrompt('File: x', '', '', '')).toBe('File: x')
  })
})
