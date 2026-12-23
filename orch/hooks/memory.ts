/**
 * The upkeep of the orchestrator's own files in `.ai/orchestrator/`, as `bin/orch-memory` does it: what its `start` answers
 * (the open migrations, or what it tidied), and the text the model gets for it.
 */

type Run = { exitCode: number; stdout: string; stderr: string }

export type MemoryStart =
  | { kind: 'nothing' }
  | { kind: 'open'; copy: string; migrations: string[] }
  | { kind: 'newer'; names: string[] }
  | { kind: 'uncopied'; why: string }
  | { kind: 'tidied'; moved: string[] }
  | { kind: 'failed'; why: string }
  | { kind: 'late' }

/** What `orch-memory start` answered; null when it did not in time. Lines it does not write are ignored. */
export function memoryStartOf(run: Run | null): MemoryStart {
  const lines = (run?.stdout ?? '').split('\n')
  const named = (word: string): string[] => lines.flatMap(line => (line.startsWith(`${word} `) ? [line.slice(word.length + 1).trim()] : []))
  const [why] = named('problem')

  if (run === null) {
    return { kind: 'late' }
  }

  if (why !== undefined) {
    return { kind: 'uncopied', why }
  }

  if (run.exitCode !== 0) {
    return { kind: 'failed', why: run.stderr.trim().split('\n')[0] || 'no reason given' }
  }

  if (named('newer').length > 0) {
    return { kind: 'newer', names: named('newer') }
  }

  if (named('open').length > 0) {
    return { kind: 'open', copy: named('copy')[0] ?? '', migrations: named('open') }
  }

  return named('moved').length > 0 ? { kind: 'tidied', moved: named('moved') } : { kind: 'nothing' }
}

/** The files are of an older orch: which migrations are open, and where the steps are. */
export function migrationsContextOf(root: string, { copy, migrations }: { copy: string; migrations: readonly string[] }): string {
  return `The files in this project's .ai/orchestrator/ are from an older orch. Open migrations, in this order: ${migrations.join(', ')}. The files as they were are in ${copy}. Before the sweep and before you read or write anything in that folder, follow "Open migrations" in ${root}/rules/upkeep.md.`
}

/** The copy a migration starts from could not be made, so none may run. */
export function uncopiedContextOf(root: string, why: string): string {
  return `The files in this project's .ai/orchestrator/ are from an older orch, but its migrations can't start: ${why}. Change nothing in .ai/orchestrator/. Tell the user what is wrong and that /orch tries again; with their go to work on without it, follow "While a migration is open" in ${root}/rules/upkeep.md.`
}

/** The check did not answer in time, as with a folder full of data, so whether migrations are open is not known. */
export function lateContextOf(root: string, repo: string): string {
  return `The check of .ai/orchestrator/ took too long, so it is not known whether migrations are open. Before the sweep and before you read or write anything there, run ${root}/bin/orch-memory start ${repo} yourself, in the background when it takes long. When it prints lines that start with open, newer or problem, read ${root}/rules/upkeep.md, "Open migrations", first.`
}

/** The project was used with a newer version of this mod, which this one could spoil. */
export function newerContextOf(names: readonly string[]): string {
  return `This project was used with a newer orch: .ai/orchestrator/migrations lists ${names.join(', ')}, which this version does not have. Change nothing in .ai/orchestrator/, run no sweep and dispatch nothing. Tell the user in one line to update the mod (claude plugin marketplace update, then /reload-plugins) and to run /orch again.`
}

/** The `/orch tidy` context: where the steps are. */
export function tidyContextOf(root: string): string {
  return `The user ran /orch tidy. <mod> is ${root}. Follow "/orch tidy", in ${root}/rules/upkeep.md.`
}

export const MIGRATE_PROMPT = 'Orchestrator mode is on: run the open migrations first. After them, load the memory, run the sweep and announce it.'
export const MIGRATE_AND_CONTINUE_PROMPT = 'Run the open migrations first. After them, pick the orchestrator work up: run the /orch continue steps.'
export const NO_MIGRATION_PROMPT = 'Orchestrator mode is on, but this project needs something from me first: tell me what, and change nothing.'
export const TIDY_PROMPT = "Tidy the orchestrator's files: run the /orch tidy steps."

/** What the user sees of the automatic tidy: it costs the model nothing. */
export function tidiedToast(moved: readonly string[]): string {
  const more = moved.length - 1

  return `orch tidied its files: ${moved[0]}${more === 0 ? '' : `, and ${more} more (log.md has them)`}`
}
