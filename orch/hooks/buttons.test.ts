import { describe, expect, test } from 'claude-code/testing'

import type { ButtonState, TestButton } from '../types'
import { buttonLabel, NEW_BUTTON_STATE, placeButtons, scriptRefusalsOf, statesAfterRun, statesStillOn, statusText, switchesToTurnOff } from './buttons'

const FOLDER = '/home/u/.cache/orch-opener/shop-12'
const TEST_RUN = '/home/u/mods/orch/bin/orch-test-run'

/** The how-to's `buttons may use` of three unlike apps: a desktop app, a web shop in containers and a phone app. */
const DESKTOP = ['./tools/poke']
const SHOP = ['./db has', './mailbox', 'docker compose exec shop', 'DB_NAME="$ORCH_TEST_NAME" ./seed']
const PHONE = ['adb shell', 'sh ./tools/notify.sh']

const refusals = (script: string, uses: string[] = []) => scriptRefusalsOf(script, { folder: FOLDER, testRun: TEST_RUN, uses })

describe('what a script may call', () => {
  test('orch-test-run, the basics and what the how-to lists pass, alone and joined', () => {
    for (const [script, uses] of [
      [`${TEST_RUN} restart ${FOLDER} --with LATENCY=200`, []],
      ['echo hello; printf "%s\\n" done && test -f /etc/hosts || true\nsleep 2', []],
      ['cat /etc/hostname | grep -q "^host$"', []],
      ["./tools/poke slow_sink '{\"kbps\": 8}'", DESKTOP],
      ['./tools/poke status | grep -q up && echo up', DESKTOP],
      ['# only a comment\n./tools/poke a \\\n  b # and one behind', DESKTOP],
      ['./db has orders', SHOP],
      ['./mailbox login "$(cat /home/u/shop/.mail-password)"', SHOP],
      ['DB_NAME="$ORCH_TEST_NAME" ./seed --late', SHOP],
      ['docker compose exec shop ./expire 12 2>&1 | cat', SHOP],
      ['adb shell am broadcast -a test.NOTIFY --es text "${USER}"', PHONE],
      ['sh ./tools/notify.sh "two words"', PHONE],
    ] as const) {
      expect(refusals(script, [...uses]), script).toEqual([])
    }
  })

  test('anything else is refused with the command, to report as needed', () => {
    expect(refusals('docker ps -a')).toEqual(['not in the how-to: docker ps -a'])
    expect(refusals('./tools/poke x\nfalse', DESKTOP)).toEqual(['not in the how-to: false'])
    expect(refusals('curl -s http://localhost/up && ./notes "a  b"', SHOP)).toEqual(['not in the how-to: curl -s http://localhost/up', 'not in the how-to: ./notes "a b"'])
    expect(refusals('node x.js; node x.js')).toEqual(['not in the how-to: node x.js'])
    expect(refusals(`./${'x'.repeat(200)}`)[0]?.length).toBeLessThan(110)
  })

  test('a listed command matches by its first words, exactly', () => {
    for (const script of ['./db drop orders', './db', './db hasnot', './db "has orders"', './db h?s', './db "$WHAT"', 'db has orders', '/repo/db has orders', './x/../db has orders', './seed', 'DB_NAME=shop ./seed', 'DB_NAME=\'$ORCH_TEST_NAME\' ./seed', 'docker compose exec web ls', 'docker compose up']) {
      expect(refusals(script, SHOP), script).toEqual([`not in the how-to: ${script}`])
    }

    expect(refusals('"./db" \'has\' orders', SHOP)).toEqual([])
  })

  test('a listed line that is no single command allows nothing', () => {
    for (const listed of ['', 'LEVEL=1', './db has && ./mailbox', './db has > /tmp/x', 'for', './db "', '$TOOL']) {
      expect(refusals('./db has x', [listed]), listed).toEqual(['not in the how-to: ./db has x'])
      expect(refusals('LEVEL=1 ./other', [listed]), listed).toEqual(['not in the how-to: LEVEL=1 ./other'])
    }
  })

  test('orch-test-run counts by its full path only', () => {
    expect(refusals(`orch-test-run restart ${FOLDER}`)).toEqual([`call orch-test-run by its full path: ${TEST_RUN}`])
    expect(refusals(`/tmp/orch-test-run restart ${FOLDER}`)).toEqual([`call orch-test-run by its full path: ${TEST_RUN}`])
  })

  test('orch-test-run runs only on the folder of this test, and only what a button is for', () => {
    for (const args of [`start ${FOLDER}`, `stop ${FOLDER}`, `refill "${FOLDER}"`, `empty ${FOLDER} --with LANGUAGE=nl`, `save ${FOLDER}`, `show ${FOLDER}`, `service up ${FOLDER} mail`]) {
      expect(refusals(`${TEST_RUN} ${args}`), args).toEqual([])
    }

    for (const args of [
      '', 'approve /tmp/question.md --repo /repo', `approve ${FOLDER}`, `new shop_13 --repo ${FOLDER}`, `remove ${FOLDER}`, `hide ${FOLDER}`, `try ${FOLDER}`, `"$WHAT" ${FOLDER}`, `s* ${FOLDER}`,
      'refill', 'refill /home/u/.cache/orch-opener/other', `refill ${FOLDER}2`, `refill ${FOLDER}/`, 'refill "$ORCH_TEST_FOLDER"', `restart --with A=b ${FOLDER}`, `service ${FOLDER} up mail`, 'service up mail', `service status ${FOLDER} mail`, `"service up" x ${FOLDER}`,
    ]) {
      expect(refusals(`${TEST_RUN} ${args}`)[0], args).toContain(`a button calls orch-test-run only for start, stop, restart, refill, empty, save, show, service up, service down, with this test's folder right behind it (${FOLDER})`)
    }
  })

  test('every command is checked: after a separator, on a new line, in a pipe and inside a substitution', () => {
    for (const script of ['true; nope', 'true && nope', 'true || nope', 'true | nope', 'true\nnope', 'true |\n nope', 'echo $(nope)', 'echo "$(nope)"', 'echo "a $(echo "$(nope)") b"', 'echo x$(true; nope)y', 'echo "$(true # )\n nope)"', "echo 'a'$(nope)", 'n\\\no\\\npe', "'nope'", 'no""pe', '\\nope', '>&2 nope', '2>/dev/null nope']) {
      expect(refusals(script).join(), script).toMatch(/^not in the how-to: /)
    }

    expect(refusals("echo '$(nope)' \"\\$(nope)\" \\$ 'a;nope' # nope")).toEqual([])
  })

  test('an assignment in front counts as the first word, so it needs the how-to too', () => {
    for (const script of ['PATH=/tmp/x grep a b', 'LD_PRELOAD=/tmp/x.so ./tools/poke', 'x=1', 'x=1; ./tools/poke "$x"', 'x+=1 ./tools/poke', 'x=$(true) ./tools/poke']) {
      expect(refusals(script, DESKTOP), script).toHaveLength(1)
      expect(refusals(script, DESKTOP)[0], script).toMatch(/^not in the how-to: \w+\+?=/)
    }
  })

  test('a script cannot pass for a try, which may stay out of sight', () => {
    expect(refusals(`ORCH_TEST_RUN_IN_TRY=${FOLDER} ${TEST_RUN} restart ${FOLDER}`)).toHaveLength(1)
    expect(refusals(`export ORCH_TEST_RUN_IN_TRY=${FOLDER}`)[0]).toContain('never in a button')
  })

  test('a script that runs nothing is refused', () => {
    expect(refusals('')).toEqual(['the script runs nothing'])
    expect(refusals(' \n# ./tools/poke', DESKTOP)).toEqual(['the script runs nothing'])
  })
})

describe('what a script may never call', () => {
  /** Each kind with commands of it, and a how-to that lists every one of their names. */
  const KINDS: [string, string[]][] = [
    ['act as administrator', ['sudo reboot', 'su - root', 'doas ls', 'pkexec ls']],
    ['change or publish the repo', ['git push', 'git -C /repo push origin x', 'git --no-pager commit -m x', 'git checkout main', 'git switch x', 'git restore .', 'git stash', 'git reset --hard', 'git merge x', 'git rebase x', 'git cherry-pick x', 'git pull', 'git revert x', 'git --attr-source x commit', 'gh pr list', 'glab mr list']],
    ['reach another machine', ['ssh host ls', 'scp a host:b', 'sftp host', 'rsync -a a host:b']],
    ['delete or overwrite', ['rm -rf x', '/bin/rm x', '\\rm x', 'r""m x', 'find . -name x -delete', 'dd if=a of=b', 'mkfs /dev/x', 'shred x']],
    ['stop a process', ['kill 1', 'pkill app', 'killall app']],
    ['start a shell', ['bash -c "ls"', 'bash -euo pipefail -c ls', 'sh', 'zsh -lc ls', '/usr/bin/dash -s', 'bash']],
    [
      'hide what it runs',
      ['eval ls', 'source x', '. x', 'env ls', 'env X=1 ls', 'xargs ls', 'command ls', 'builtin echo', 'exec ls', 'nohup ls', 'timeout 5 ls', 'alias a=ls', 'trap ls EXIT', 'export PATH=x', 'cd /x', 'find . -exec ls {} +', 'find . -okdir ls {} +', 'git -c alias.x=push x', 'printf -v PATH x', 'printf -vPATH x', '$TOOL x', '"$TOOL" x', '${TOOL} x', '"$(echo ls)" x', '/bin/r? x', '{ls,-a}', '~/x'],
    ],
  ]
  const listAll = KINDS.flatMap(([, commands]) => commands.flatMap(command => [command, command.split(' ')[0] ?? '']))

  test('each kind is refused, also when the how-to lists it', () => {
    for (const [kind, commands] of KINDS) {
      for (const command of commands) {
        expect(refusals(command), command).toEqual([`never in a button (${kind}): ${command}`])
        expect(refusals(command, listAll), command).toEqual([`never in a button (${kind}): ${command}`])
      }
    }
  })

  test('each kind is refused after a separator, in a pipe, and in a substitution in and out of quotes', () => {
    for (const [kind, commands] of KINDS) {
      for (const command of commands) {
        for (const script of [`true && ${command}`, `true; ${command}`, `true\n${command}`, `echo x | ${command}`, `echo $(${command})`, `echo "a $(${command}) b"`, `X=1 ${command}`]) {
          expect(refusals(script, listAll)[0], script).toContain(`never in a button (${kind}): `)
        }
      }
    }
  })

  test('each kind is refused behind a listed command that runs its arguments, also as one quoted text', () => {
    for (const script of ['docker compose exec shop rm -rf /data', 'docker compose exec shop /bin/rm x', 'docker compose exec shop sh -c "ls"', 'docker compose exec shop git push', 'docker compose exec shop "rm -rf /data"']) {
      expect(refusals(script, SHOP)[0], script).toMatch(/^never in a button \(/)
    }

    expect(refusals("adb shell 'cd /sdcard && rm -r x'", PHONE)).toEqual(["never in a button (delete or overwrite): adb shell 'cd /sdcard && rm -r x'"])
    expect(refusals('adb shell su 0 ls', PHONE)).toEqual(['never in a button (act as administrator): adb shell su 0 ls'])
  })

  test('the same words as plain text or as part of a path are no command', () => {
    for (const script of ['echo rm -rf x', 'echo "sudo rm"', 'grep -q kill /etc/hosts', './tools/poke source env exec time', `./tools/poke ${FOLDER}/files/rm`, './tools/poke "please kill it"', './tools/poke \'{"text": "rm x; su"}\'']) {
      expect(refusals(script, DESKTOP), script).toEqual([])
    }
  })

  test('a shell may run one file, when the how-to names both', () => {
    expect(refusals('sh ./tools/notify.sh now', PHONE)).toEqual([])
    expect(refusals('sh ./tools/other.sh', PHONE)).toEqual(['never in a button (start a shell): sh ./tools/other.sh'])
    expect(refusals('echo ls | sh', [...PHONE, 'sh'])).toEqual(['never in a button (start a shell): sh'])
  })
})

describe('what the check cannot read', () => {
  test('it is refused whole, and the reason says what to write instead', () => {
    for (const [script, what] of [
      ['cat <<EOF\nrm x\nEOF', '<'],
      ['cat <<< x', '<'],
      ['./tools/poke < /etc/hosts', '<'],
      ['cat <(ls)', '<'],
      ['echo `ls`', '`'],
      ['echo "`ls`"', '`'],
      ['./tools/poke &', '&'],
      ['./tools/poke & rm x', '&'],
      ['./tools/poke &> /dev/null', '&'],
      ['./tools/poke |& cat', '&'],
      ['(./tools/poke)', '('],
      ['poke() { ./tools/poke; }', '('],
      ['x=(a b)', '('],
      ['echo $((1 + 2))', '$(('],
      ['echo ${x:-$(ls)}', '${'],
      ['echo ${x[0]}', '${'],
      ["echo $'\\x72m'", "$'"],
      ['echo $"x"', '$"'],
      ['echo $?', '$?'],
      ['echo "x', '"'],
      ["echo 'x", "'"],
      ['echo "$(ls', '$('],
      ['echo x \\', '\\'],
      ['echo )', ')'],
      ['echo x >', '>'],
      [`echo x >| ${FOLDER}/a`, '>'],
      ['echo x >& /etc/x', '>'],
      ['./tools/poke a\rrm x', 'control character'],
      ['./tools/poke a\0b', 'control character'],
    ] as const) {
      const [reason, ...more] = refusals(script, DESKTOP)

      expect(more, script).toEqual([])
      expect(reason, script).toContain('cannot check this: ')
      expect(reason, script).toContain(what)
    }
  })

  test('shell grammar around commands is named as such, once, and not as a missing command', () => {
    const reason = 'only plain commands, no if, for, { or [: join them with && or ||, and write a condition with test'

    for (const script of ['if ./tools/poke; then ./tools/poke; fi', 'while ./tools/poke; do true; done', '{ ./tools/poke; }', '! ./tools/poke', '[ -f /x ]']) {
      expect(refusals(script, [...DESKTOP, 'if', '{', '!', '[']), script).toEqual([reason])
    }

    expect(refusals('for x in 1 2; do ./tools/poke "$x"; done', DESKTOP)).toEqual([reason])
  })
})

describe('the test folder', () => {
  test('cp, mkdir, touch, chmod and > work inside it', () => {
    for (const script of [
      `cp ${FOLDER}/files/a "${FOLDER}/files/b c"`,
      `cp -rf ${FOLDER}/files/a ${FOLDER}/files/b`,
      `mkdir -p ${FOLDER}/files/a/b`,
      `touch ${FOLDER}/files/a`,
      `chmod 000 ${FOLDER}/files/a`,
      `chmod -R u+rw,g-w ${FOLDER}/files`,
      `chmod -w ${FOLDER}/files/a`,
      `echo x > ${FOLDER}/files/a`,
      `echo x >>${FOLDER}/files/a 2>&1`,
      `> ${FOLDER}/files/a`,
      './tools/poke x > /dev/null 2>/dev/null',
      './tools/poke x >&2',
    ]) {
      expect(refusals(script, DESKTOP), script).toEqual([])
    }
  })

  test('outside it they are refused, with the path', () => {
    for (const [script, path] of [
      [`cp ${FOLDER}/files/a /home/u/b`, '/home/u/b'],
      [`cp /home/u/b ${FOLDER}/files/a`, '/home/u/b'],
      ['mkdir /tmp/x', '/tmp/x'],
      ['touch x', 'x'],
      ['touch ~/x', '~/x'],
      [`chmod 600 ${FOLDER}-other/x`, `${FOLDER}-other/x`],
      [`chmod 000 ${FOLDER}`, FOLDER],
      [`chmod 000 ${FOLDER}/`, `${FOLDER}/`],
      [`touch ${FOLDER}/../x`, `${FOLDER}/../x`],
      [`touch ${FOLDER}/files/../a`, `${FOLDER}/files/../a`],
      [`touch ${FOLDER}/files/..`, `${FOLDER}/files/..`],
      [`touch ${FOLDER}/{a,../../b}`, `${FOLDER}/{a,../../b}`],
      [`touch ${FOLDER}/.*`, `${FOLDER}/.*`],
      ['touch "$HOME/x"', '"$HOME/x"'],
      [`touch ${FOLDER}/$(echo ../x)`, `${FOLDER}/$(echo ../x)`],
      [`touch '${FOLDER}/a' '../b'`, "'../b'"],
      ['echo x > /etc/x', '/etc/x'],
      ['echo x >x', 'x'],
      ['echo x 2>> /etc/x', '/etc/x'],
      [`echo x > ${FOLDER}/../x`, `${FOLDER}/../x`],
      ['echo x > "$HOME/x"', '"$HOME/x"'],
      ['./tools/poke "$(echo x > /etc/x)"', '/etc/x'],
      ['> /etc/x', '/etc/x'],
      ['echo x > /dev/null/../sda', '/dev/null/../sda'],
    ] as const) {
      expect(refusals(script, DESKTOP), script).toEqual([`not a full path inside the test folder: ${path}`])
    }
  })

  test('an option that could hold a path or that is not known counts as one', () => {
    for (const [script, option] of [
      [`cp -t/etc ${FOLDER}/a`, '-t/etc'],
      [`cp -tetc ${FOLDER}/a`, '-tetc'],
      [`cp --target-directory=/etc ${FOLDER}/a`, '--target-directory=/etc'],
      [`touch -r /etc/x ${FOLDER}/a`, '-r'],
      [`chmod --reference=/etc/x ${FOLDER}/a`, '--reference=/etc/x'],
      [`chmod 4755 ${FOLDER}/a`, '4755'],
    ] as const) {
      expect(refusals(script)[0], script).toBe(`not a full path inside the test folder: ${option}`)
    }
  })

  test('listing cp in the how-to does not free it from the folder', () => {
    expect(refusals('cp /a /b', ['cp', '/bin/cp'])).toHaveLength(2)
    expect(refusals('/bin/cp /a /b', ['cp', '/bin/cp'])).toHaveLength(2)
  })

  test('without a usable folder nothing is inside it', () => {
    for (const folder of ['', '/', 'shop-12', '/home/u/../x']) {
      expect(scriptRefusalsOf(`touch ${folder}/x`, { folder, testRun: TEST_RUN, uses: [] }), folder).toEqual([`not a full path inside the test folder: ${folder}/x`])
    }
  })
})

/** A button as the opener saves it: an action without a case, unless said otherwise. */
const button = (id: string, more: Partial<TestButton> = {}): TestButton => ({ id, label: id, about: 'Does it.', case: '', on: 'true', off: null, effect: null, does: null, ...more })
const switchButton = (id: string, effect: 'app' | 'data' | 'outside', more: Partial<TestButton> = {}): TestButton => button(id, { off: 'true', effect, ...more })

describe('the case a button sits under', () => {
  const placed = (name: string, cases: string[]) => {
    const { top, cases: placed } = placeButtons([button('b', { case: name })], cases)

    return top.length > 0 ? 'top' : placed.flatMap((buttons, i) => (buttons.length > 0 ? [cases[i]] : [])).join()
  }
  const SHOP_CASES = ['Case 1: an order', 'Case 23, a late payment: pay', 'Case 2: a mail goes out', 'Case 2.1: it fails', 'Case 2b: twice', 'case  4 (slow): wait']

  test('a name is the start of the text, up to the end of a word or number', () => {
    expect(placed('Case 2', SHOP_CASES)).toBe('Case 2: a mail goes out')
    expect(placed('Case 23', SHOP_CASES)).toBe('Case 23, a late payment: pay')
    expect(placed('Case 2.1', SHOP_CASES)).toBe('Case 2.1: it fails')
    expect(placed('Case 2b', SHOP_CASES)).toBe('Case 2b: twice')
    expect(placed('Case 23, a late payment', SHOP_CASES)).toBe('Case 23, a late payment: pay')
    expect(placed('Case 1:', SHOP_CASES)).toBe('Case 1: an order')
    expect(placed(' CASE 4 ', SHOP_CASES)).toBe('case  4 (slow): wait')
    expect(placed('Case 2.', SHOP_CASES)).toBe('Case 2: a mail goes out')
    expect(placed('Case 1: an order', SHOP_CASES)).toBe('Case 1: an order')
  })

  test('c2, the name of a case in a test file, and Case 2, as state.md has it, are the same case', () => {
    const files = ['c1 An order', 'c2 A mail goes out', 'c23 A late payment']

    expect(['c2', 'C2', 'c2 A mail', 'Case 2', 'c23'].map(name => placed(name, files))).toEqual(['c2 A mail goes out', 'c2 A mail goes out', 'c2 A mail goes out', 'c2 A mail goes out', 'c23 A late payment'])
    expect(['c2', 'c23', 'c3'].map(name => placed(name, SHOP_CASES))).toEqual(['Case 2: a mail goes out', 'Case 23, a late payment: pay', 'top'])
  })

  test('without a name, a fitting case or a single fitting case the button goes to the top', () => {
    for (const name of ['', ' ', 'Case 3', 'Case', 'Cas', 'an order', '#1']) {
      expect(placed(name, SHOP_CASES), name).toBe('top')
    }

    expect(placed('Case 1', ['Case 1: x', 'Case 1: y'])).toBe('top')
    expect(placed('Case 1', [])).toBe('top')
  })

  test('every button gets one place, in the order saved', () => {
    const buttons = [button('restart', { does: 'restart' }), button('late', { case: 'Case 23' }), button('refill', { does: 'refill' }), button('mail', { case: 'Case 2' }), button('later', { case: 'Case 23' })]
    const { top, cases } = placeButtons(buttons, SHOP_CASES)
    const ids = (some: TestButton[]) => some.map(one => one.id)

    expect(ids(top)).toEqual(['restart', 'refill'])
    expect(cases.map(ids)).toEqual([[], ['late', 'later'], ['mail'], [], [], []])
  })
})

describe('what a press changes', () => {
  const ON: ButtonState = { isRunning: false, onSince: 1, lastRun: { at: 1, isOk: true, output: '' }, okCount: 1 }
  const restart = button('restart', { does: 'restart' })
  const refill = button('refill', { does: 'refill' })
  const buttons = [restart, refill, switchButton('slow', 'app'), switchButton('expired', 'data'), switchButton('mailbox', 'outside'), switchButton('idle', 'outside')]
  const states = { slow: ON, expired: ON, mailbox: ON, idle: NEW_BUTTON_STATE }
  const ok = { at: 9, isOk: true, output: '' }
  const isOn = (after: Record<string, ButtonState>) => Object.fromEntries(['slow', 'expired', 'mailbox', 'idle'].map(id => [id, after[id]?.onSince != null]))

  test('a restart ends the switches in the app, a refill also those in the data, and one outside has to be turned off first', () => {
    expect(isOn(statesAfterRun(restart, buttons, states, ok, null))).toEqual({ slow: false, expired: true, mailbox: true, idle: false })
    expect(isOn(statesAfterRun(refill, buttons, states, ok, null))).toEqual({ slow: false, expired: false, mailbox: true, idle: false })
    expect(switchesToTurnOff(refill, buttons, states).map(one => one.id)).toEqual(['mailbox'])
    expect(switchesToTurnOff(restart, buttons, states)).toEqual([])
    expect(statesAfterRun(restart, buttons, states, ok, null).slow).toEqual(NEW_BUTTON_STATE)
  })

  test('an ordinary button changes no switch, and neither does a failed restart or refill', () => {
    const failed = { at: 9, isOk: false, output: 'x' }

    expect(isOn(statesAfterRun(button('plain'), buttons, states, ok, null))).toEqual(isOn(states))
    expect(switchesToTurnOff(button('plain'), buttons, states)).toEqual([])
    expect(isOn(statesAfterRun(restart, buttons, states, failed, null))).toEqual(isOn(states))
    expect(isOn(statesAfterRun(refill, buttons, states, failed, null))).toEqual(isOn(states))
  })

  test('a switch that restarts the app ends the others in the app, not itself', () => {
    const debug = switchButton('debug', 'app', { does: 'restart' })
    const after = statesAfterRun(debug, [...buttons, debug], states, ok, null)

    expect(after.debug?.onSince).toBe(9)
    expect(after.slow?.onSince).toBeNull()
  })

  test('a switch goes on and off with each success; a failed on stays off and a failed off stays on', () => {
    const slow = switchButton('slow', 'app')
    const press = (from: Record<string, ButtonState>, at: number, isOk: boolean) => statesAfterRun(slow, [slow], from, { at, isOk, output: '' }, null)

    expect(press({}, 5, false).slow?.onSince).toBeNull()
    expect(press({}, 5, true).slow?.onSince).toBe(5)
    expect(press(press({}, 5, true), 6, false).slow?.onSince).toBe(5)
    expect(press(press({}, 5, true), 6, true).slow?.onSince).toBeNull()
  })

  describe('what orch-test-run noted since', () => {
    const first = { app: 'run 1', data: 'filled 1' }
    const onIn = (noted: typeof first | null) => buttons.reduce<Record<string, ButtonState>>((before, one) => (one.off === null ? before : statesAfterRun(one, buttons, before, ok, noted)), {})
    const now = (noted: typeof first | null, before = onIn(first)) => isOn(statesStillOn(buttons, before, noted))

    test('another run of the app ends the switches in the app, other data those in the data, and one outside stays', () => {
      expect(now({ app: 'run 2', data: 'filled 1' })).toEqual({ slow: false, expired: true, mailbox: true, idle: true })
      expect(now({ app: 'run 2', data: 'filled 2' })).toEqual({ slow: false, expired: false, mailbox: true, idle: true })
      expect(now({ app: 'run 1', data: 'filled 2' })).toEqual({ slow: true, expired: false, mailbox: true, idle: true })
      expect(statesStillOn(buttons, onIn(first), { app: 'run 2', data: 'filled 1' }).slow).toEqual(NEW_BUTTON_STATE)
    })

    test('in the same run, or when nothing can be read, now or when it went on, the states are the same ones', () => {
      expect(statesStillOn(buttons, states, first)).toBe(states)

      for (const [then, later] of [[first, { ...first }], [first, null], [null, first]] as const) {
        const before = onIn(then)

        expect(statesStillOn(buttons, before, later)).toBe(before)
      }
    })

    test('a switch that is running is left to its own end, and one whose off failed still says so', () => {
      const { slow } = onIn(first)
      const failed = { at: 12, isOk: false, output: 'not ready' }
      const second = { app: 'run 2', data: 'filled 1' }

      expect(statesStillOn(buttons, { slow: { ...slow!, isRunning: true } }, second).slow?.onSince).toBe(9)
      expect(statesStillOn(buttons, { slow: { ...slow!, lastRun: failed } }, second).slow).toEqual({ isRunning: false, onSince: null, lastRun: failed, okCount: 1 })
    })

    test('a switch counts from the run its last "on" left', () => {
      const slow = switchButton('slow', 'app')
      const press = (from: Record<string, ButtonState>, app: string, isOk = true) => statesAfterRun(slow, [slow], from, { ...ok, isOk }, { app, data: '' })
      const on = press({}, 'run 2')

      expect(on.slow?.during).toBe('run 2')
      expect(press(on, 'run 3', false).slow?.during).toBe('run 2')
      expect(press(on, 'run 2').slow?.during).toBeUndefined()
    })
  })

  test('the states given stay as they were, and a run that ended is no longer running', () => {
    const before = { plain: { ...NEW_BUTTON_STATE, isRunning: true } }
    const after = statesAfterRun(button('plain'), [button('plain')], before, ok, null)

    expect(before.plain.isRunning).toBe(true)
    expect(after.plain).toEqual({ isRunning: false, onSince: null, lastRun: ok, okCount: 1 })
  })
})

describe('the text on and beside a button', () => {
  const at = (hours: number, minutes: number) => new Date(2026, 11, 20, hours, minutes).getTime()
  const after = (pressed: TestButton, ...runs: [number, boolean, string?][]) =>
    runs.reduce<Record<string, ButtonState>>((states, [time, isOk, output]) => statesAfterRun(pressed, [pressed], states, { at: time, isOk, output: output ?? '' }, null), {})[pressed.id] ?? NEW_BUTTON_STATE
  const notify = button('notify', { label: 'Send a notification' })
  const slow = switchButton('slow', 'app', { label: 'Slow stream' })

  test('an action: not run yet, running, ok with the time and the count, failed', () => {
    expect(statusText(notify, NEW_BUTTON_STATE)).toBe('not run yet')
    expect(statusText(notify, { ...after(notify, [at(14, 2), true]), isRunning: true })).toBe('running...')
    expect(statusText(notify, after(notify, [at(14, 2), true]))).toBe('ok 14:02')
    expect(statusText(notify, after(notify, [at(9, 2), true], [at(9, 3), true], [at(9, 4), false], [at(9, 5), true]))).toBe('ok 09:05, 3 times')
    expect(statusText(notify, after(notify, [at(9, 2), true], [at(9, 3), false, 'starting\nno device\n']))).toBe('failed: no device')
  })

  test('a switch: on since, ok once it is off again, and a failure in either position', () => {
    expect(statusText(slow, after(slow, [at(14, 9), true]))).toBe('on since 14:09')
    expect(statusText(slow, after(slow, [at(14, 9), true], [at(14, 12), true]))).toBe('ok 14:12')
    expect(statusText(slow, after(slow, [at(14, 9), true], [at(14, 12), false, 'no answer']))).toBe('failed: no answer')
    expect(statusText(slow, after(slow, [at(14, 9), false, 'no answer']))).toBe('failed: no answer')
  })

  test('a failure shows the last line with text in it, on one line and without colors', () => {
    const failed = (output: string) => statusText(notify, after(notify, [at(9, 2), false, output]))

    expect(failed('one\r\n\u001b[31mError:\u001b[0m\tno disk  \r\n\n  \n')).toBe('failed: Error: no disk')
    expect(failed('10%\r20%\rstopped')).toBe('failed: stopped')
    expect(failed(' \n')).toBe('failed: no output')
  })

  test('a switch says on its button which way it is', () => {
    expect(buttonLabel(notify, after(notify, [at(9, 2), true]))).toBe('Send a notification')
    expect(buttonLabel(slow, NEW_BUTTON_STATE)).toBe('Slow stream: off')
    expect(buttonLabel(slow, after(slow, [at(9, 2), true]))).toBe('Slow stream: ON')
  })
})
