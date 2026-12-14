---
name: upgrade-dependencies
description: Use when upgrading, updating, or bumping dependencies/packages in a repo, including major version bumps that need code changes or migration guides, across one or many package managers (npm, pub, gradle, composer, pip/poetry, cargo, go modules, bundler, nuget, docker image tags, GitHub Actions and other CI pins, etc.).
---

# Upgrade Dependencies

## Overview

Upgrade in widening blast radius: free upgrades first as one boring batch per manager, then majors one **minimal group** at a time, each with its own code changes and its own commit.

**Core rule — what stops a major upgrade:** the ONLY blocker is a version conflict you cannot resolve. Needing to change our own code is NEVER a blocker — do the code changes and upgrade it.

A repo can have several package managers, and they can be coupled (a Composer package needs an npm asset build; a Gradle plugin floor is raised by a Flutter plugin major). Treat every manager, and cross-manager coupling, as in scope.

## Phase 0 — Branch first

Do all of this on a fresh branch cut from the default branch, never directly on it. Fetch and branch straight from the remote default so you get its latest tip without disturbing your local default or working tree:

```sh
git fetch origin
git switch -c chore/upgrade-dependencies origin/<default-branch>
```

Every commit below lands on this branch; the whole upgrade set becomes one PR at the end.

## Phase 0.1 — Detect every package manager

Scan the repo for manifests **and version pins**. Dependencies don't only live in package manifests — the language runtime, the framework, docker image tags, and pinned tool versions in CI and scripts are all upgrade surfaces. Each is independent with its own commands. Don't assume one; find all.

| Manager | Manifest | List outdated | Upgrade within constraints |
|---|---|---|---|
| npm/yarn/pnpm | `package.json` | `npm outdated` | `npm update` |
| Dart/Flutter | `pubspec.yaml` | `flutter pub outdated` | `flutter pub upgrade` |
| Composer | `composer.json` | `composer outdated` | `composer update` |
| pip/poetry/uv | `requirements*.txt`, `pyproject.toml` | `pip list --outdated` / `poetry show -o` | `poetry update` |
| Cargo | `Cargo.toml` | `cargo outdated` | `cargo update` |
| Go | `go.mod` | `go list -u -m all` | `go get -u=patch ./...` |
| Bundler | `Gemfile` | `bundle outdated` | `bundle update --patch` |
| NuGet | `*.csproj` | `dotnet list package --outdated` | edit + `dotnet restore` |
| Gradle | `build.gradle*` | (plugin/version checks) | edit + build |
| Maven | `pom.xml` | `mvn versions:display-dependency-updates` | edit by hand + build (manifest-only, no lock) |
| Language runtime | `.nvmrc`, `.tool-versions`, `go` directive in `go.mod`, `requires-python`, `"php"` in `composer.json`, SDK constraint | check current stable / EOL | bump the pin + verify |
| Framework | its own manifest entry | framework release/upgrade page | treat as a major (Phase 3) |
| Docker images | `docker-compose*.yml`, `FROM` lines, k8s manifests, CI `image:`/`services:` | compare pinned tags upstream | bump the **tag** (not Dockerfile build logic). A `@sha256:` digest is resolved from the new tag with `docker buildx imagetools inspect <image>:<tag>`, never kept from the old one |
| GitHub Actions | `.github/workflows/*.y*ml`, `.github/actions/**/action.y*ml` (workflows, composite actions, reusable workflows) | `grep -rhoE 'uses: [^ ]+' .github`, then `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name` per action (a reusable workflow `o/r/.github/workflows/x.yml@ref` is checked under `o/r`) | bump the pin within its major as a batch; a major bump is a group (Phase 3) |
| GitLab CI | `.gitlab-ci.yml`, `.gitlab/**/*.yml` | `include:` entries with `ref:`, `component:` versions (`...@1.2.0`) and `image:` tags, compared upstream | bump the ref, component version or tag |
| Other CI | `Jenkinsfile`, etc. | pinned action / tool / image versions | bump the pins |
| Scripts | `scripts/`, `Makefile`, shell/CI helpers | pinned tool versions / download URLs | bump the pins |

The list column is read-only — safe to run everywhere before changing anything.

**Pinning style.** The inventory lists every pin with its style, and you keep the repo's style in each file: a major tag (`@v4`), a full version (`@v4.1.7`), or a SHA with its version in a comment (`@<40-hex> # v4.1.7`). Never switch styles inside an upgrade, not even to a safer one. A SHA pin moves together with its comment: take the new SHA with `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha` and write the new version in the comment, so the two never disagree. An image digest follows the same rule: `image:tag@sha256:...` gets the digest of the new tag.

**Language and framework upgrades are floor-raising.** A newer runtime or framework version is often what *unblocks* a package major, so when a major requires it, the runtime/framework bump becomes part of that major's minimal group (Phase 4). They otherwise follow the same read-migration-guide + classify flow as any major. **Docker images** means bumping the pinned image tags where prebuilt images are referenced (compose, CI, k8s) — the tag, not rewriting the Dockerfile's build steps.

## Phase 1 — Green baseline per manager

Before touching anything, confirm each surface currently builds/tests green (its lint + test + codegen). Never upgrade on top of red — a later failure must be unambiguously caused by the upgrade. If a surface starts red, stop and report it.

## Phase 2 — Easy upgrades (patch + minor), one batch per manager

Run the within-constraints upgrade command for each manager. Then per manager: regenerate/build, run its checks, commit as one boring batch (e.g. `chore(deps): upgrade <manager> deps within constraints`). These need no migration reading — they resolve by definition. Commit a manager's manifest and its lock file together. CI pins that move within their major are one more batch: `chore(deps): bump CI action pins within majors`.

Note the version ranges you crossed (from → to, per package). Phase 4.5 reads the changelogs across those ranges for new features; the upgrade itself stays boring.

## Phase 3 — Major upgrades: classify each one

For every remaining major (a bump the constraints won't take yet), do this before touching code:

1. **Read the migration guide / changelog.** Check the changelog in the repo/package, search online, AND use context7: `resolve-library-id` then `query-docs` for the migration/breaking-changes for that version. Don't upgrade a major blind.
2. **Classify what making it resolve requires:**

```dot
digraph classify {
  rankdir=LR;
  "What does upgrading this major require?" [shape=diamond];
  "Only our own code changes\n(adapt calls, renamed APIs, config)" [shape=box];
  "Another package must move to a version\nthat conflicts with something we can't move" [shape=box];
  "NOT a constraint → upgrade it\n(do the code changes)" [shape=box];
  "Constraint → leave it alone,\nnote why" [shape=box];
  "What does upgrading this major require?" -> "Only our own code changes\n(adapt calls, renamed APIs, config)";
  "What does upgrading this major require?" -> "Another package must move to a version\nthat conflicts with something we can't move";
  "Only our own code changes\n(adapt calls, renamed APIs, config)" -> "NOT a constraint → upgrade it\n(do the code changes)";
  "Another package must move to a version\nthat conflicts with something we can't move" -> "Constraint → leave it alone,\nnote why";
}
```

The "resolvable/not-resolvable" flag from a tool (e.g. `pub outdated`) is a hint, not the verdict — it only sees version constraints, not whether our code can adapt. A major that a tool calls "not upgradable within constraints" is fine if the only reason is our own code needs changes.

## Phase 4 — Apply per minimal group, one commit each

For each major that passed classification, determine its **minimal group**: the smallest set of packages that must move together for the solve to resolve and compile. A group may span package managers (bump the Composer package and the npm asset it depends on together). Keep groups minimal — don't batch unrelated majors just because they're both available.

**Climb one major at a time.** When a package is several majors behind, don't jump straight to the newest. Go v4 → v5, get it green and committed, then v5 → v6, and so on. Each hop gets its own migration guide, its own code changes, and its own commit, so a break is always attributable to a single version step and the intermediate deprecation warnings tell you what the next hop wants.

Do this whenever it's possible — skip a step only when the ladder genuinely isn't there:

- An intermediate version doesn't exist for your platform/runtime, or its solve can't resolve at all (e.g. v5 needs a runtime you only get by also going to v6).
- The package's own migration guide documents the multi-major jump as the supported path (some projects only publish v4 → v8 upgrade docs).
- The intermediate is a yanked, security-broken, or explicitly skipped release.

When you skip steps, say so in the commit message and treat the jump as one group.

**When the major needs another package to move, grow the group only as much as forced:**

1. Try upgrading the required package **on its own** first. If it goes cleanly (resolves + green), commit it alone — the major may now just resolve, and you never grouped anything.
2. If it can't go alone (it drags in yet another package), add the smallest next package that makes it resolve, and repeat. The group grows one forced package at a time, never more.
3. A group may end up spanning several packages and managers — that's fine as long as each was genuinely forced.
4. **Leave the major alone only as the last resort:** when the group can't be made to resolve at *any* size because it needs a version of some package you can't move (no compatible release exists). That immovable conflict is the only real constraint — reached after trying to grow the group, not before.

Per group:
1. Bump the group's constraints (in every manager involved).
2. Make the code changes the migration requires.
3. Regenerate/build, run checks, and for runtime-risk deps (plugins, navigation, auth, realtime, secure storage) drive the actual flow, not just tests.
4. Commit the version bumps + their code changes together, message naming the major and why (e.g. `chore(deps): upgrade <pkg> to vN`). One commit per minimal group so a bisect can pin any regression.

## Phase 4.5 — Harvest new features from the changelogs

Upgrading only buys the fixes. The features shipped along the way are already paid for and sitting unused — this phase finds them.

Re-read the changelogs across every range you crossed (the Phase 2 minors *and* the Phase 4 majors), this time reading past the breaking-changes section for what was **added**. What you're hunting for:

- New APIs that replace a workaround, helper, or hand-rolled util in our code.
- Features that let us **delete** code — the package now does what we wrote ourselves.
- Newly deprecated APIs we still call. Not broken yet, but it's the next major's breaking change, and fixing it now is cheap.
- New defaults or config we're overriding with what is now the default anyway.

Grep the codebase for the thing each candidate would replace. A feature nothing in our code would use is not a finding — drop it.

**Keep it out of the upgrade commits.** An upgrade commit contains the bump plus the code changes the migration *forced*, nothing more; that's what keeps a bisect meaningful and the PR reviewable. Adopting a new feature is optional refactoring, and mixing it in disguises which change caused a regression.

**Deprecations are the exception: fix them now, on this branch.** Every deprecated API we still call gets its fix as a `refactor(<scope>): ...` commit, one per package, after the upgrade commits. It is the next major's breaking change and the fix is usually a line or two, so it belongs in this PR and is not a follow-up. It is never a `chore(deps):` commit, so the bump commits stay clean for a bisect. The PR body lists these fixes as done.

Feature adoption goes to the human. Report each finding as: the package + version that added it, what in our code it would replace, and rough size. Then let the human choose:

1. **Separate commits on this branch** — only for small, self-evident swaps, each its own `refactor:` commit, clearly not a `chore(deps):` one.
2. **A follow-up PR** — the default for anything with real surface area. The upgrade PR stays a clean upgrade.
3. **Nothing** — logged in the PR body, and that's a legitimate outcome. Don't push it.

## Phase 5 — One PR for the whole upgrade set

Push the branch and open a single PR into the default branch covering all the commits. Default the merge to **squash** unless the repo convention says otherwise. The PR body lists what was upgraded (per manager), which majors were left alone and why (the immovable conflicts from Phase 4), the Phase 4.5 deprecation fixes, the Phase 4.5 feature findings with what was decided for each, and any manual verification done.

```sh
git push -u origin chore/upgrade-dependencies
gh pr create --base <default-branch> --title "chore: upgrade dependencies" --body "..."
```

## Lock files

A lock file is never deleted, never edited by hand and never regenerated from scratch. This holds for every ecosystem, with or without an orchestrator. When both sides changed a manifest and its lock (a merge, or landing a group's commit on another branch), do these four steps:

1. **Resolve the manifest by hand** so it holds both sides' constraints. Conflicts on adjacent lines are mechanical: keep both, and keep JSON and TOML valid. If one package's constraint or pin differs between the sides, stop and report both versions. The one exception is `go.mod`, its `go` directive included: take the higher version, as Go's minimal version selection would.
2. **Reset the lock to the target branch's version**: `git show MERGE_HEAD:<lock> > <lock>` in a merge, the same with `HEAD` when landing a group's commit.
3. **Reconcile with the package manager**, re-applying this side's packages. Take the package list from the lock diff between this side's base and its tip, not from the manifest diff: an in-range bump changes only the lock.
   - Composer: `composer update <pkgs> -W`.
   - npm: `npm install`, then `npm update <pkgs>`. Without the second command, lock-only bumps are dropped.
   - Yarn classic: `yarn install`, then `yarn upgrade <pkgs>`. Yarn berry: `yarn install --mode=update-lockfile`, then `yarn up -R <pkgs> --mode=update-lockfile`.
   - pnpm: `pnpm install --lockfile-only`, then `pnpm update <pkgs> --lockfile-only` (`pnpm update -r <pkgs> --lockfile-only` next to a `pnpm-workspace.yaml`).
   - NuGet: `dotnet restore --force-evaluate -p:RestoreLockedMode=false`. It has no per-package form: check the packages afterwards.
   - pip-tools: `pip-compile` with the options and sources from the lock's own header, then the same with `-P <pkg>` for each package.
   - The other managers: the adapter's docstring in the orch mod's `bin/relock.d/` gives its two commands and the docs they come from.
4. **Check the lock diff** for downgrades, unrelated bumps and a changed manifest, run the tests, and commit the manifest and the lock together.

`orch-relock` (from the orch mod, whose `bin/` is on the Bash `PATH` while it is enabled) does steps 2 to 4 for one lock file, with an adapter per ecosystem:

```sh
orch-relock <lockfile> --take <target-ref> --reapply <from-ref> <to-ref> [--run '<prefix>']
orch-relock --pins <file>... [--fix]
orch-relock --list
```

- **Relock.** Run it from the lock file's own directory after step 1. In a merge: `--take MERGE_HEAD --reapply "$(git merge-base HEAD MERGE_HEAD)" HEAD`. Landing a group commit C: `--take HEAD --reapply C^ C`. It re-applies the packages whose versions differ between `<from-ref>` and `<to-ref>`. `--run '<prefix>'` goes in front of every manager command, for a manager that only runs inside a container (`docker exec -u sail -w <dir> <container>`).
- **Exit codes.** 0 prints `relocked <file> (<ecosystem>): N re-applied, M dependencies moved` and stages the lock. 1 means a check or the reconcile failed: `manifest unresolved: <file>`, a downgrade, an unrelated bump, a changed manifest, a removed package still locked, or `reconcile failed: <error>`. The line names the packages and versions. 2 means it could not run: `<cmd> not found; pass --run`, a bad ref, a target with no such lock, or `no adapter for <file>; supported: ...`. Stop on 1 or 2 and fix the cause. Never hand-edit the lock to get past it. A `moved without a known cause` line (Gradle) is not fatal, but read it.
- **Pins.** `--pins` checks that every SHA pin and image digest in the files you pass still matches the tag it names: `uses: o/r@<40-hex> # v4.1.7` must equal `gh api repos/o/r/commits/v4.1.7 --jq .sha`, and `image:tag@sha256:...` must match `docker buildx imagetools inspect`. It prints `pins ok`, or names the file and line and exits 1. `--fix` rewrites the SHA or digest and keeps the comment. Run it on every workflow, Dockerfile, compose or k8s file a merge or a landing touched. A major-tag pin like `@v4` has nothing to check.
- **List.** `--list` prints, per adapter, its lock, manifest and pin patterns. Use it to tell whether a file is a lock, a manifest or a pin.

Manifest-only files (plain `requirements.txt`, Maven, Docker image references, GitHub Actions, GitLab CI, runtime pins like `.nvmrc`; not `go.mod`, which the Go adapter owns, its `go` directive included) have no lock: only step 1 applies, and `orch-relock` exits 2 on them with `manifest-only: resolve by hand`. A lock format with no adapter exits 2 `no adapter`: do the four steps by hand with the manager's own commands, and still do step 4.

## In an orchestrator (orch mode)

This section applies only when your brief says `orch mode: <role>`. Without that line, ignore it and run Phases 0 to 5 alone. In orch mode an orchestrator dispatches the agents named here, and you cannot reach the user: whatever needs a decision goes in your report. There are four roles: the owner (`orch mode: split check after Phase 3`), a group executor (`orch mode: group executor`), a researcher (`orch mode: researcher`) and a split sub-executor (`orch mode: split sub-executor`).

### Owner: the split check

The owner is one opus agent. It runs the inventory, owns the upgrade branch and the PR, and lands every group. Run Phases 0 to 3 for every ecosystem, CI and Docker included: the branch `chore/upgrade-dependencies` from `origin/<default-branch>`, the inventory, the green baseline, one batch commit per manager, and the classification of each major. Then count. A major counts even when you later mark its group `owner`.

Fan out at 2 or more majors that need code changes, or when there is a framework major. Count across every ecosystem, CI included.

- A major needs code changes when its breaking-change list matches what we use: a grep hit on a renamed or removed API, a config key or a test helper, or, for a CI action, an input, an output or a runner requirement our workflows use.
- A runtime bump counts when it needs code. A minor that turns out to need code counts as a major.
- Framework means the framework the app is built on, plus its admin or UI framework: Laravel, Filament, Livewire, Symfony, Rails, Django, Spring, ASP.NET, Flutter, Next, Nuxt and the like.

**Below the threshold**, carry on alone: no plan, no approval step, the skill as written. Keep counting as you go (see Re-planning). The PR is a draft when a major touches UI, ready otherwise, as at the threshold below.

**At or above it:**

1. If a major needs the new runtime floor, commit the runtime bump first.
2. Push, and open the PR: a draft when a major touches UI, ready otherwise.
3. Report a wave plan and wait. The orchestrator asks for approval, then sends you the group branches.

The wave plan holds, in this order:

- `Slug: deps-<yyyy-mm-dd>` as the first line;
- the upgrade branch, its tip SHA and the PR number;
- `Runtime rebuild before wave 1: <runtime> <version>`, when step 1 committed a runtime bump;
- every group: its packages, its ladder steps and why it is one group, marked `executor` or `owner`. Form the groups on paper with Phase 4's minimal-group rules, from what each major forces. An executor that finds more forced packages grows its group, or re-plans when the package belongs to another group. `owner` is for a major you judge trivial: a bump with no code change beyond a rename or two. You do those yourself during integration. A framework major gets an opus executor, the rest sonnet;
- one researcher per package with a large changelog range from the minor and patch batch (hundreds of lines of release notes, or many releases), with the range;
- the landing order, and any major left alone so far, with the reason.

The wave plan is a plan, not a status report: your brief lifts the report's line cap for it.

### Group executor

Your brief gives the group, the upgrade branch and its tip SHA. You work in your own worktree.

- Branch `<upgrade-branch>--<pkg>` from the tip SHA, where `<pkg>` is a short name without `/` or `@` (`filament` for `filament/filament`). It stays local: never push it and never open a PR.
- Make one commit per step on the ladder, each with its own subject (`chore(deps): upgrade <pkg> to vN`), and run the suite.
- A CI group also runs `orch-relock --pins` on the files it touched, and `actionlint` when it is installed.
- Before you report, rewrite fix-up commits into one commit per step.
- Report the commits to land (SHA and subject, in ladder order; a merge of the upgrade branch is not one of them), the suite summary line, what you left alone and why, and the deprecations and features in your range.
- When the run turns out different from the plan, re-plan (see Re-planning).

### Researcher

Read-only, no branch. You get one package and its version range from the minor and patch batch.

- Read the changelogs for that range (the repo, online, context7) for what was added, what is deprecated and what breaks, as Phase 4.5 does.
- Read our code at the upgrade branch's tip SHA with `git grep <sha> -- <pattern>`, never in the root checkout.
- Write the findings to `<repo>/.ai/orchestrator/plans/<slug>-research/<pkg>.md` (an absolute path): per finding, the version, what in our code it touches and the size.
- Report in 3 lines.

### Integration

When every wave-1 job has reported, the orchestrator sends you the group branches in landing order and the research paths. Work through this list:

1. **Land each group commit C**, in order:
   - `git cherry-pick --no-commit <C>`;
   - resolve the manifests as in Lock files step 1;
   - `orch-relock <lock> --take HEAD --reapply <C>^ <C>` for every lock file C touched;
   - `orch-relock --pins <files>` for every workflow, Dockerfile, compose or k8s file C touched;
   - run the suite and fix inside the same commit;
   - `git commit -m "<C's subject>"`.
2. **Do the `owner` groups yourself**, one commit per ladder step.
3. **Apply every deprecation fix** from the group reports and the research files, one `refactor(<scope>): ...` commit per package (Phase 4.5).
4. **Do the runtime bump last**, unless it already went in before wave 1 (the plan's `Runtime rebuild before wave 1` line). If testing it needs the shared runtime rebuilt, commit, stop, and report `runtime commit ready, needs <runtime> rebuild`. The orchestrator rebuilds and resumes you.
5. **Push**, with the commit gate before and after. Then wait for the PR's checks with `gh pr checks --watch`, since CI groups are only really tested there. Fix a failure in the commit of the group that caused it. These are your own commits, so `git commit --fixup <C>` followed by `git rebase -r --autosquash origin/<default-branch>` is allowed before the next push, which then needs `--force-with-lease`.
6. **Write the PR body** as Phase 5 lists it, plus a "Re-plans" line for each re-plan.
7. **Report**, with the feature-adoption findings as numbered questions.

### Re-planning

The plan changes while the upgrade runs, in both directions. A single-agent run that turns out bigger becomes a wave plan. A fanned-out run can split a group, merge coupled groups, fold a trivial group into the owner or add groups. Every re-plan starts with your report. Its first line is `Re-plan: <kind>: <what>`, or `Re-planned: <kind>: <what>` when you have already done it. An escalation, a new package group and a runtime rebuild wait for approval through a new plan. Every other kind the orchestrator relays in one line and the work goes on. Jobs a re-plan does not touch keep running while it waits. An escalation's report has two parts: the `Re-plan: Escalation: ...` line first, then the wave plan, which starts on the next line with its own `Slug: deps-<yyyy-mm-dd>`.

| Kind | Noticed by | First line of your report | Waits for approval |
|---|---|---|---|
| Escalation | owner, on the single-agent path | `Re-plan: Escalation: <what>` | yes |
| New group | executor or owner | `Re-plan: New group: <pkg> vN` | yes |
| Runtime floor | executor | `Re-plan: Runtime floor: <pkg> needs <runtime> <version>` | yes |
| Split | executor | `Re-plan: Split: <pkg> into <n> areas: <a>, <b>, <c>` | no |
| Merge coupled groups | executor | `Re-plan: Merge coupled groups: <pkg> coupled with <other pkg>` | no |
| Fold into owner | executor or owner | `Re-planned: Fold into owner: <pkg> is trivial` | no |
| Leave alone | anyone | `Re-planned: Leave alone: <pkg>, <why>` | no |
| Landing order | owner | `Re-planned: Landing order: <order>` | no |

Growing a group by forced packages (Phase 4) needs no approval either: say so in your report.

**Never commit red to hand work over.** Whenever you stop for a re-plan, everything finished is committed and green. Half-done work is saved as a patch and removed from the worktree, never committed red:

```sh
git add -N .
git diff > <repo>/.ai/orchestrator/plans/<slug>-wip/<pkg>.patch
git restore --staged --worktree .
```

`git add -N .` puts new files in the patch. A group executor that has commits since its branch started saves them too with `git diff <fork> > ...`, where `<fork>` is the commit the group branch started from. The one red commit that is allowed is the local `wip(deps)` bump commit of a split: it is never pushed and never lands, because the combined commits replace it.

**Escalation.** For the owner on the single-agent path. Re-check after every batch commit, after every group commit, and whenever a major's real changes outgrow its classification. Escalate when the remaining work now meets the fan-out threshold (a minor that needs code counts as a major), or when one major needs more than about 40 changed files.

1. Stop at a clean point. If the batch broke on a minor, take that package out of the batch (keep it at its old version: restore the manifest and the lock, then update the other packages by name), commit the rest of the batch green, and make the minor a group. Batches already committed stay as they are. Save half-done group work as a patch.
2. Push, and open the PR as a draft if there is none, so the plan has a tip SHA and a PR to land in.
3. Report a wave plan for what is left, as in the split check (after the `Re-plan: Escalation: ...` line): `Slug: deps-<yyyy-mm-dd>`, a "Done so far" section, the groups marked `executor` or `owner`, and the patch paths. Then wait. Do not push on alone.

**New group.** A package major that the accepted plan lacks, such as a new release or something the inventory missed. A package a group is forced to move is not one: that is growing the group. Finish or park your own work, and report the proposed group in the wave plan's group format. Once it is accepted, the orchestrator dispatches that group's executor from the upgrade branch's current tip. Your own group still gets its normal report when you finish it, and integration waits for the new group too.

**Runtime floor.** Your major needs a newer runtime than the plan has. Park with your work committed locally and report. The owner commits the runtime bump on the upgrade branch, the orchestrator rebuilds the shared runtime, and then resumes you: run `git merge <upgrade-branch> -m '<one line>'` to get the bump and carry on. The upgrade branch is a local ref of the same repository, so the owner does not need to push it for you to merge it.

**Split.** After the bump, the forced changes run past about 40 files, in areas that can be fixed independently (for example Filament resources, tables and tests).

1. Commit the bump alone as `wip(deps): bump <pkg> to vN`, locally. Code changes you had already made beyond the bump are not part of it: save them as a patch (see above) for the sub-executors.
2. Report the sub-areas, each with disjoint file globs, and wait.
3. The orchestrator dispatches one sonnet `orch:worker` sub-executor per area on `<upgrade-branch>--<pkg>--<area>`, branched from your wip commit. A sub-executor changes only its globs, commits locally and reports.
4. When they have all reported, the orchestrator messages you to combine: merge the sub-branches (disjoint files, so they merge clean), run the suite, then `git reset --soft <fork>` and recommit as one commit per ladder step. If two areas touched one file, resolve it while combining. If you can't, report it, and the orchestrator hands you that area's work as a patch.
5. Report as a normal group.

One level only: a sub-area that is still too big stays with its sub-executor.

**Merge coupled groups.** Your major forces another group's package. Save your work as a patch, report `coupled with <pkg>` and stop. The orchestrator tells the other group's agent to take both groups and hands it your patch. If you are that agent, apply the patch with `git apply` and carry on, one commit per ladder step as before.

**Fold into owner.** A running executor that finds its group trivial just finishes, since that is cheaper than handing it over, and reports `trivial`: the `Re-planned: Fold into owner: ...` line first, then its normal group report. The owner re-marks a group that is not yet dispatched as `owner` and does it during integration.

**Leave alone.** For an immovable conflict (Phase 4, rule 4). Commit nothing for that major and say why in your report. The PR body lists it as left alone.

**Landing order.** The owner changes it when the groups need it, and says so in its report.

If the user rejects a re-plan with Feedback, the orchestrator sends it to you and you revise it. If they choose to leave that major alone, it becomes a Leave alone. The PR body gets one "Re-plans" line per re-plan, of every kind.

## Common Mistakes

- **Big-bang upgrade.** Everything at once means you can't tell what broke. Batch only the free ones; majors go one minimal group at a time.
- **Treating code changes as a blocker.** They never are. The only blocker is an unresolvable version conflict.
- **Upgrading a major without reading its migration guide** (changelog + online + context7). You'll miss silent breaking changes.
- **Missing a package manager**, or missing cross-manager coupling — a major in one manager can force or be forced by one in another.
- **Only looking at package manifests.** The runtime version, framework, docker image tags, and pinned tool versions in CI and scripts are dependencies too — check them all.
- **Reading changelogs only for what breaks.** The added features are already paid for; skipping them means keeping workarounds the package now handles, and calling APIs that are deprecated today and gone next major.
- **Smuggling feature adoption into an upgrade commit.** The bump plus its forced code changes, nothing more. Optional refactoring goes in its own commit or its own PR, or a bisect can't tell an upgrade regression from a refactor bug.
- **Jumping several majors in one go.** v4 straight to v8 stacks four sets of breaking changes into one unattributable break. Climb one major at a time whenever the intermediate versions exist and resolve.
- **Over-grouping commits.** One minimal group per commit; don't cluster unrelated majors.
- **Forcing a constrained major through** with overrides/pins. That trades a clean upgrade for a hidden conflict — leave it, note it.
- **Deleting, hand-editing or regenerating a lock file.** Reset it to the target's version and reconcile with the package manager (Lock files).
- **Taking the package list from the manifest diff.** An in-range bump changes only the lock, so the manifest diff misses it. Use the lock diff.
- **Switching pin style.** A repo that pins actions by SHA keeps SHAs, one that uses `@v4` keeps `@v4`. The upgrade is not the place to change it.
- **A SHA pin whose comment names another version.** `orch-relock --pins` finds it and `--fix` repairs it.
- **Pushing on alone after the run outgrew one agent.** Once the remaining work meets the fan-out threshold, stop at a clean point and report a wave plan (Re-planning).
- **Committing red to hand work over.** Save half-done work as a patch and keep the branch green.
