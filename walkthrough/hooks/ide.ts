import type { EngineInterface } from 'claude-code'

import { run } from './git'

/**
 * An IDE this session can show files in, IDE-agnostic:
 * - `ide`: Claude Code's own IDE connection (`/ide`: VS Code, Cursor, Windsurf, a JetBrains IDE with the Claude
 *   plugin), which opens a file and selects text in it;
 * - `mcp`: an IDE's own MCP server with an `open_file_in_editor` tool (a JetBrains IDE's built-in server), which
 *   opens a file without a line.
 */
export type Ide = { kind: 'ide'; name: string } | { kind: 'mcp'; name: string; server: string; tool: string }

/** The server name Claude Code gives its IDE connection. */
const IDE_SERVER = 'ide'
const OPEN_TOOL = 'open_file_in_editor'

/** Editors started from a terminal when no IDE is connected: each gets the file and the line its own way. */
const LAUNCHERS: readonly { name: string; argv: (path: string, line: number) => string[] }[] = [
  ...['code', 'cursor', 'windsurf', 'codium'].map(bin => ({ name: bin, argv: (path: string, line: number) => [bin, '-g', `${path}:${line}`] })),
  { name: 'zed', argv: (path, line) => ['zed', `${path}:${line}`] },
  ...['phpstorm', 'pstorm', 'idea', 'webstorm', 'pycharm', 'goland', 'rider', 'clion', 'rubymine', 'rustrover'].map(bin => ({
    name: bin,
    argv: (path: string, line: number) => [bin, '--line', String(line), path],
  })),
]

/** A server's name as people say it: `phpstorm` is PhpStorm, `claude_ai_X` stays as it is. */
function nameOf(server: string): string {
  const known: Record<string, string> = { phpstorm: 'PhpStorm', intellij: 'IntelliJ IDEA', idea: 'IntelliJ IDEA', webstorm: 'WebStorm', pycharm: 'PyCharm', goland: 'GoLand', rider: 'Rider', jetbrains: 'JetBrains IDE' }

  return known[server.toLowerCase()] ?? server
}

/** The IDE connected to this session, from the tools it lists; null when none is. */
export async function connectedIde($: EngineInterface): Promise<Ide | null> {
  let names: string[] = []

  try {
    names = (await $.tool.list()).map(tool => tool.name)
  } catch {
    return null
  }

  if (names.some(name => name.startsWith(`mcp__${IDE_SERVER}__`))) {
    return { kind: 'ide', name: 'the IDE' }
  }

  for (const name of names) {
    const match = /^mcp__(.+)__(.+)$/.exec(name)

    if (match !== null && match[2] === OPEN_TOOL) {
      return { kind: 'mcp', name: nameOf(match[1] ?? ''), server: match[1] ?? '', tool: OPEN_TOOL }
    }
  }

  return null
}

/** The shortest run of lines from `line` down (at most 5) that is found once in the file, to select it by text. */
export function uniqueTextAt(text: string, line: number): string | undefined {
  const lines = text.split('\n')

  for (let count = 1; count <= 5; count += 1) {
    const part = lines.slice(line - 1, line - 1 + count).join('\n')

    if (part.trim() !== '' && text.indexOf(part) === text.lastIndexOf(part)) {
      return part
    }
  }

  const first = lines[line - 1] ?? ''

  return first.trim() === '' ? undefined : first
}

export type Opened = { ok: true; via: string } | { ok: false; error: string }

/**
 * Shows `path` (absolute) at `line` in `ide`. `select` is text found once in the file: Claude Code's IDE
 * connection selects it, which puts the line in view; an IDE's own server opens the file alone.
 * `isFront` false leaves the focus where it is, where the IDE allows that.
 */
export async function openInIde($: EngineInterface, ide: Ide, root: string, path: string, select?: string, isFront = true): Promise<Opened> {
  try {
    const result =
      ide.kind === 'ide'
        ? await $.mcp.call(IDE_SERVER, 'openFile', {
            filePath: path,
            preview: false,
            ...(select === undefined ? {} : { startText: select, endText: select }),
            selectToEndOfLine: false,
            makeFrontmost: isFront,
          })
        : await $.mcp.call(ide.server, ide.tool, { filePath: path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path, projectPath: root })

    if (result.isError) {
      const said = result.content.map(block => block.text ?? '').join(' ').trim()

      return { ok: false, error: `${ide.name} could not open ${path}${said === '' ? '' : `: ${said}`}` }
    }

    return { ok: true, via: ide.name }
  } catch (error) {
    return { ok: false, error: `${ide.name} could not open ${path}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Starts the first editor found on the PATH at `path`:`line`; for a terminal session with no IDE connected. */
export async function openWithLauncher($: EngineInterface, root: string, path: string, line: number): Promise<Opened> {
  for (const launcher of LAUNCHERS) {
    const opened = await run($, launcher.argv(path, line), root, 15_000)

    if (opened.ok) {
      return { ok: true, via: launcher.name }
    }
  }

  return { ok: false, error: 'No IDE is connected and no editor command was found. Run /ide, or start your IDE with its MCP server on.' }
}
