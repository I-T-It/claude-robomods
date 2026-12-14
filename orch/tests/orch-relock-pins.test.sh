#!/usr/bin/env bash
# Tests of bin/orch-relock --pins and of the manifest-only adapters: GitHub Actions (SHA pins against their tag comment),
# Docker (image digests against their tag), GitLab CI and runtime pins (manifest-only, nothing to check). The default
# cases use a fake gh and a fake docker; the ORCH_LIVE=1 cases at the end use the real ones and need the network.
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

hex64() { printf '%64s' '' | tr ' ' "$1"; }
A="sha256:$(hex64 a)" B="sha256:$(hex64 b)" B0="sha256:$(printf 'b0%.0s' {1..32})" C="sha256:$(hex64 c)"
E="sha256:$(hex64 e)" N1="sha256:$(hex64 1)" N2="sha256:$(hex64 2)"
CHECKOUT=b4ffde65f46336ab88eb53be808477a3936bae11 STALE=1111111111111111111111111111111111111111

# fake_gh_api <commits file>: the sandbox's gh answers `gh api repos/<owner>/<repo>/commits/<ref> --jq .sha` from the
# "<owner>/<repo> <ref> <sha>" lines of the file; an unknown ref is a 404. $FAKE_GH/api.fail holds the stderr of a gh that
# fails otherwise (no network); every call is logged to $FAKE_GH/calls.log.
fake_gh_api() {
  cp "$1" "$FAKE_GH/commits"
  cat >"$SANDBOX/bin/gh" <<'FAKE'
#!/usr/bin/env bash
d="$FAKE_GH"
echo "$*" >>"$d/calls.log"
if [[ "${1:-}" == api && "${2:-}" == repos/*/commits/* ]]; then
  if [[ -f "$d/api.fail" ]]; then cat "$d/api.fail" >&2; exit 1; fi
  path="${2#repos/}" repo="${path%%/commits/*}" ref="${path#*/commits/}"
  sha="$(awk -v k="$repo $ref" '$1 " " $2 == k { print $3 }' "$d/commits")"
  if [[ -n "$sha" ]]; then echo "$sha"; exit 0; fi
  echo 'gh: Not Found (HTTP 404)' >&2
  exit 1
fi
echo "fake gh: unexpected call: $*" >&2
exit 1
FAKE
  chmod +x "$SANDBOX/bin/gh"
}

# fake_docker <digests file>: a docker on PATH that answers `docker buildx imagetools inspect --format {{json .Manifest}}
# <ref>` from the "<ref> <digest> [<platform digest>]" lines of the file, with the JSON buildx prints (the digest of the
# tag, and the digest of one platform's manifest under "manifests"); an unknown ref is "not found". $FAKE_DOCKER/fail
# holds the stderr of a docker that fails otherwise; every call is logged to $FAKE_DOCKER/calls.log.
fake_docker() {
  FAKE_DOCKER="$SANDBOX/docker-state"
  mkdir -p "$FAKE_DOCKER"
  cp "$1" "$FAKE_DOCKER/digests"
  : >"$FAKE_DOCKER/calls.log"
  export FAKE_DOCKER
  cat >"$SANDBOX/bin/docker" <<'FAKE'
#!/usr/bin/env bash
d="$FAKE_DOCKER"
echo "$*" >>"$d/calls.log"
if [[ "${1:-} ${2:-} ${3:-}" != 'buildx imagetools inspect' ]]; then echo "fake docker: unexpected call: $*" >&2; exit 1; fi
if [[ -f "$d/fail" ]]; then cat "$d/fail" >&2; exit 1; fi
ref="${!#}"
line="$(awk -v k="$ref" '$1 == k' "$d/digests")"
if [[ -z "$line" ]]; then echo "ERROR: docker.io/library/$ref: not found" >&2; exit 1; fi
read -r _ digest platform <<<"$line"
manifests=''
[[ -n "$platform" ]] && manifests=", \"manifests\": [{\"digest\": \"$platform\", \"platform\": {\"os\": \"linux\"}}]"
printf '{\n  "mediaType": "application/vnd.oci.image.index.v1+json",\n  "digest": "%s",\n  "size": 855%s\n}\n' "$digest" "$manifests"
FAKE
  chmod +x "$SANDBOX/bin/docker"
}

docker_calls() { cat "$FAKE_DOCKER/calls.log"; }

# pins_repo <fixture tree>: $REPO is a git repo with a commit holding a copy of the tree.
pins_repo() {
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO"
  cp -R "$1/." "$REPO/"
  git init -q "$REPO"
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=tester -c user.email=tester@example.com commit -q -m tree
}

# without_tool <tool> <args>: orch-relock in $REPO with a PATH that has python3 and git and no <tool>.
without_tool() {
  local tool="$1"
  shift
  mkdir -p "$SANDBOX/minimal"
  # sys.executable, not `command -v`: a pyenv or asdf shim is a bash script that needs a fuller PATH than this one.
  ln -sf "$(python3 -c 'import sys; print(sys.executable)')" "$SANDBOX/minimal/python3"
  ln -sf "$(command -v git)" "$SANDBOX/minimal/git"
  run_in "$REPO" env PATH="$SANDBOX/minimal" "$RELOCK" "$@"
}

assert_file() { # <file> <expected text file> <what>
  cmp -s "$1" "$2" || fail "$3: $1 differs from $2: $(diff "$2" "$1" | head -6 | tr '\n' '|')"
}

# ---------------------------------------------------------------------------------------------------------------------
# GitHub Actions

actions_matching_pins_pass() {
  pins_repo "$FIXTURES/actions/repo"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/ci.yml .github/actions/setup/action.yml
  assert_status 0 'matching pins'
  assert_out 'pins ok (3 checked)' 'two in the workflow, one in the composite action'
  assert_no_out ':' 'no problem line'
  # one call per tag; not for @v4, a pin without a tag comment, a comment that is no version, a local action,
  # a docker:// action or a commented-out line
  [[ "$(cat "$FAKE_GH/calls.log")" == $'api repos/actions/checkout/commits/v4.1.1 --jq .sha\napi repos/actions/setup-node/commits/v4.0.2 --jq .sha' ]] \
    || fail "the gh calls were: $(tr '\n' '|' <"$FAKE_GH/calls.log")"
}

actions_reusable_workflow_paths_resolve_to_the_repo() {
  pins_repo "$FIXTURES/actions/repo"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/release.yml
  assert_status 0 'a reusable workflow call, plain and quoted'
  assert_out 'pins ok (2 checked)' 'both calls are checked'
  [[ "$(cat "$FAKE_GH/calls.log")" == 'api repos/acme/shared/commits/v2.0.0 --jq .sha' ]] \
    || fail "the path is not part of the repo; the gh calls were: $(tr '\n' '|' <"$FAKE_GH/calls.log")"
}

actions_mismatch_names_file_line_and_both_shas() {
  pins_repo "$FIXTURES/actions/repo-stale"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/ci.yml
  assert_status 1 'a SHA that is not the tag'"'"'s'
  assert_out ".github/workflows/ci.yml:6: actions/checkout: v4.1.1 is $CHECKOUT, not the pinned $STALE" 'the problem line'
  assert_no_out '.github/workflows/ci.yml:7:' 'the matching pin is not named'
  assert_no_out 'pins ok' 'no ok line'
}

actions_fix_rewrites_the_sha_and_keeps_the_comment() {
  pins_repo "$FIXTURES/actions/repo-stale"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  sed "6s/$STALE/$CHECKOUT/" "$FIXTURES/actions/repo-stale/.github/workflows/ci.yml" >"$SANDBOX/expected.yml"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/ci.yml --fix
  assert_status 0 '--fix'
  assert_out ".github/workflows/ci.yml:6: fixed actions/checkout v4.1.1: $STALE -> $CHECKOUT" 'names the fix'
  assert_out 'pins ok (2 checked)' 'the summary'
  assert_file "$REPO/.github/workflows/ci.yml" "$SANDBOX/expected.yml" 'only the SHA changes: the comment and the other pin stay'
  run_in "$REPO" "$RELOCK" --pins .github/workflows/ci.yml
  assert_status 0 'the fixed file passes'
}

actions_unknown_tag_is_a_problem_not_a_crash() {
  pins_repo "$FIXTURES/actions/repo-stale"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/gone.yml
  assert_status 1 'a tag that does not exist'
  assert_out '.github/workflows/gone.yml:6: acme/shared: tag v9.9.9 not found' 'names the tag'
  run_in "$REPO" "$RELOCK" --pins .github/workflows/gone.yml --fix
  assert_status 1 '--fix has nothing to fix it with'
  assert_file "$REPO/.github/workflows/gone.yml" "$FIXTURES/actions/repo-stale/.github/workflows/gone.yml" 'the file is left alone'
}

actions_cannot_check_exits_2() {
  pins_repo "$FIXTURES/actions/repo"
  fake_gh_api "$FIXTURES/actions/commits.txt"
  echo 'error connecting to api.github.com' >"$FAKE_GH/api.fail"
  run_in "$REPO" "$RELOCK" --pins .github/workflows/ci.yml
  assert_status 2 'gh fails for another reason than a missing tag'
  assert_out 'cannot check actions/checkout v4.1.1: error connecting to api.github.com' 'says what and why'
  rm -f "$SANDBOX/bin/gh"
  without_tool gh --pins .github/workflows/ci.yml
  assert_status 2 'no gh on PATH'
  assert_out 'gh not found' 'names the tool'
}

# ---------------------------------------------------------------------------------------------------------------------
# Docker

docker_finds_every_reference_form() {
  pins_repo "$FIXTURES/docker/repo"
  fake_docker "$FIXTURES/docker/digests.txt"
  run_in "$REPO" "$RELOCK" --pins Dockerfile docker-compose.yml .gitlab-ci.yml .github/workflows/ci.yml k8s/deploy.yaml
  assert_status 0 'matching digests'
  # Dockerfile 2 (FROM, FROM --platform; scratch, a stage and a comment are not), compose 3 (a quoted one, one with a
  # comment; a tag with no digest is not), GitLab 3 (image: name:, a service, a service with name:), a workflow 2
  # (container, service), k8s 1 (a registry with a port)
  assert_out 'pins ok (11 checked)' 'every form is found'
  [[ "$(docker_calls)" == "$(printf 'buildx imagetools inspect --format {{json .Manifest}} %s\n' node:20-alpine nginx:1.27 postgres:16 \
    ghcr.io/acme/app:2.1.0 redis:7 registry.local:5000/team/img:1.0)" ]] \
    || fail "the docker calls (one per image:tag) were: $(docker_calls | tr '\n' '|')"
}

docker_mismatch_names_file_line_and_both_digests() {
  pins_repo "$FIXTURES/docker/repo-stale"
  fake_docker "$FIXTURES/docker/digests.txt"
  run_in "$REPO" "$RELOCK" --pins Dockerfile.stale
  assert_status 1 'a digest that is not the tag'"'"'s'
  assert_out "Dockerfile.stale:1: node:20-alpine: the tag is $A, not the pinned $N1" 'the problem line'
  assert_no_out 'Dockerfile.stale:2:' 'a digest of one platform of the tag passes'
  assert_no_out 'pins ok' 'no ok line'
}

docker_fix_rewrites_the_digest_and_keeps_the_rest() {
  pins_repo "$FIXTURES/docker/repo-stale"
  fake_docker "$FIXTURES/docker/digests.txt"
  sed "s/$N1/$A/" "$FIXTURES/docker/repo-stale/Dockerfile.stale" >"$SANDBOX/expected.dockerfile"
  sed "s/$N1/$C/; s/$N2/$E/" "$FIXTURES/docker/repo-stale/docker-compose.stale.yml" >"$SANDBOX/expected.yml"
  run_in "$REPO" "$RELOCK" --pins Dockerfile.stale docker-compose.stale.yml --fix
  assert_status 0 '--fix'
  assert_out "Dockerfile.stale:1: fixed node:20-alpine: $N1 -> $A" 'names the Dockerfile fix'
  assert_out "docker-compose.stale.yml:3: fixed postgres:16: $N1 -> $C" 'names the compose fix'
  assert_out "docker-compose.stale.yml:5: fixed ghcr.io/acme/app:2.1.0: $N2 -> $E" 'names the other compose fix'
  assert_out 'pins ok (4 checked)' 'the summary'
  assert_file "$REPO/Dockerfile.stale" "$SANDBOX/expected.dockerfile" 'only the digest changes'
  assert_file "$REPO/docker-compose.stale.yml" "$SANDBOX/expected.yml" 'the quotes and the comment stay'
}

docker_unknown_tag_is_a_problem_not_a_crash() {
  pins_repo "$FIXTURES/docker/repo-stale"
  fake_docker "$FIXTURES/docker/digests.txt"
  run_in "$REPO" "$RELOCK" --pins Dockerfile.gone
  assert_status 1 'a tag that does not exist'
  assert_out 'Dockerfile.gone:1: redis:9: not found' 'names the image'
}

docker_cannot_check_exits_2() {
  pins_repo "$FIXTURES/docker/repo"
  fake_docker "$FIXTURES/docker/digests.txt"
  echo 'ERROR: failed to do request: dial tcp: no such host' >"$FAKE_DOCKER/fail"
  run_in "$REPO" "$RELOCK" --pins Dockerfile
  assert_status 2 'docker fails for another reason than a missing tag'
  assert_out 'cannot check node:20-alpine: ERROR: failed to do request: dial tcp: no such host' 'says what and why'
  rm -f "$SANDBOX/bin/docker"
  without_tool docker --pins Dockerfile
  assert_status 2 'no docker on PATH'
  assert_out 'docker not found' 'names the tool'
  printf 'FROM node:20\n' >"$REPO/Dockerfile.plain"
  without_tool docker --pins Dockerfile.plain
  assert_status 0 'a file without a digest needs no docker'
}

# ---------------------------------------------------------------------------------------------------------------------
# Manifest-only: --list, relock mode, --pins

# list_field <adapter> <manifests|pins>: the patterns --list printed ($OUT) for the adapter, one per line.
list_field() {
  local line
  line="$(grep -E "^$1 " <<<"$OUT")"
  if [[ "$2" == manifests ]]; then
    line="${line#*manifests: }"
    line="${line%%  pins: *}"
  else
    line="${line#*  pins: }"
  fi
  tr ' ' '\n' <<<"$line"
}

assert_list_has() { # <adapter> <manifests|pins> <pattern>...
  local adapter="$1" field="$2" got want
  shift 2
  got="$(list_field "$adapter" "$field")"
  for want in "$@"; do
    grep -qxF -- "$want" <<<"$got" || fail "--list: $adapter $field lack $want (has: $(tr '\n' ' ' <<<"$got"))"
  done
}

adapters_are_listed_with_their_patterns() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  local name line
  for name in actions docker gitlab runtime; do
    line="$(grep -E "^$name +locks:" <<<"$OUT")"
    [[ -n "$line" ]] || { fail "--list has no $name adapter"; continue; }
    [[ "$line" == *'locks: - (manifest-only)'* ]] || fail "$name is not listed as manifest-only: $line"
  done
  assert_list_has actions manifests '.github/workflows/*.y*ml' '.github/actions/**/action.y*ml'
  assert_list_has actions pins '.github/workflows/*.y*ml' '.github/actions/**/action.y*ml'
  assert_list_has docker manifests 'Dockerfile*' '*compose*.y*ml' '.gitlab-ci.y*ml' '.gitlab/*.y*ml' '.github/workflows/*.y*ml' 'k8s/*.y*ml'
  assert_list_has docker pins 'Dockerfile*' '*compose*.y*ml' '.gitlab-ci.y*ml' '.gitlab/*.y*ml' '.github/workflows/*.y*ml' 'k8s/*.y*ml'
  assert_list_has gitlab manifests '.gitlab-ci.y*ml' '.gitlab/*.y*ml'
  assert_list_has runtime manifests .nvmrc .node-version .tool-versions .python-version rust-toolchain rust-toolchain.toml
  assert_list_has gitlab pins -
  assert_list_has runtime pins -
}

manifest_only_files_exit_2_in_relock_mode() {
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO/.gitlab/ci" "$REPO/.github/workflows"
  local file
  for file in .gitlab-ci.yml .gitlab/ci/test.yml .nvmrc .node-version .tool-versions .python-version rust-toolchain.toml \
    Dockerfile docker-compose.yml .github/workflows/ci.yml; do
    echo 'x' >"$REPO/$file"
  done
  git init -q "$REPO"
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=tester -c user.email=tester@example.com commit -q -m tree
  for file in .gitlab-ci.yml .gitlab/ci/test.yml .nvmrc .node-version .tool-versions .python-version rust-toolchain.toml \
    Dockerfile docker-compose.yml .github/workflows/ci.yml; do
    run_in "$REPO" "$RELOCK" "$file" --take HEAD --reapply HEAD HEAD
    assert_status 2 "$file"
    assert_out "$file is manifest-only" "$file is named as a manifest"
    assert_out 'resolve by hand' "$file: what to do"
  done
  run_in "$REPO" "$RELOCK" .gitlab-ci.yml --take HEAD --reapply HEAD HEAD
  assert_out '(docker, gitlab)' 'both adapters that know the file are named'
}

gitlab_and_runtime_files_have_no_pins_of_their_own() {
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO/.gitlab/ci"
  printf 'include:\n  - component: gitlab.com/acme/components/build@1.2.3\n' >"$REPO/.gitlab/ci/test.yml"
  echo 20.11.1 >"$REPO/.nvmrc"
  printf '[toolchain]\nchannel = "1.80"\n' >"$REPO/rust-toolchain.toml"
  git init -q "$REPO"
  run_in "$REPO" "$RELOCK" --pins .nvmrc rust-toolchain.toml
  assert_status 0 'runtime pins'
  assert_out '.nvmrc: no pins checked' 'nothing checks .nvmrc'
  assert_out 'rust-toolchain.toml: no pins checked' 'nothing checks rust-toolchain.toml'
  assert_out 'pins ok (0 checked)' 'the summary'
  run_in "$REPO" "$RELOCK" --pins .gitlab/ci/test.yml
  assert_status 0 'a GitLab include'
  assert_out 'pins ok (0 checked)' 'no digest, so no pin'
  assert_no_out 'no pins checked' 'the docker adapter reads the GitLab image: lines'
}

# ---------------------------------------------------------------------------------------------------------------------
# Live: the real gh and docker, over the network. ORCH_LIVE=1 only.

# live_case <name> <function> <tool>: a test case that runs only with ORCH_LIVE=1, and needs <tool> on PATH.
live_case() {
  [[ "${ORCH_LIVE:-}" == 1 ]] || return 0
  if ! command -v "$3" >/dev/null 2>&1; then
    printf 'skipped: %s not installed\n' "$3"
    return 0
  fi
  test_case "$1" "$2"
}

live_gh_checks_a_real_action_pin() {
  rm -f "$SANDBOX/bin/gh" # the real one
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO/.github/workflows"
  git init -q "$REPO"
  local file=.github/workflows/ci.yml
  printf 'jobs:\n  t:\n    steps:\n      - uses: actions/checkout@%s # v4.1.1\n' "$CHECKOUT" >"$REPO/$file"
  run_in "$REPO" "$RELOCK" --pins "$file"
  assert_status 0 'the real SHA of actions/checkout v4.1.1'
  assert_out 'pins ok (1 checked)' 'the summary'
  printf 'jobs:\n  t:\n    steps:\n      - uses: actions/checkout@%s # v4.1.1\n' "$STALE" >"$REPO/$file"
  run_in "$REPO" "$RELOCK" --pins "$file"
  assert_status 1 'a wrong SHA'
  assert_out "$file:4: actions/checkout: v4.1.1 is $CHECKOUT, not the pinned $STALE" 'the real answer is named'
  run_in "$REPO" "$RELOCK" --pins "$file" --fix
  assert_status 0 '--fix'
  assert_same_file "$REPO/$file" <(printf 'jobs:\n  t:\n    steps:\n      - uses: actions/checkout@%s # v4.1.1\n' "$CHECKOUT") 'the pin is rewritten'
  printf 'jobs:\n  t:\n    steps:\n      - uses: actions/checkout@%s # v0.0.0-no-such-tag\n' "$STALE" >"$REPO/$file"
  run_in "$REPO" "$RELOCK" --pins "$file"
  assert_status 1 'a tag that does not exist'
  assert_out 'actions/checkout: tag v0.0.0-no-such-tag not found' 'names the tag'
}

live_docker_checks_a_real_image_digest() {
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO"
  git init -q "$REPO"
  # The digest of alpine:3.20 moves with every rebuild, so ask docker for it by another route than the adapter's.
  local digest
  digest="$(docker buildx imagetools inspect alpine:3.20 2>/dev/null | awk '/^Digest:/ { print $2; exit }')"
  [[ "$digest" == sha256:* ]] || { fail "docker gave no digest for alpine:3.20: '$digest'"; return; }
  printf 'FROM alpine:3.20@%s\nRUN true\n' "$digest" >"$REPO/Dockerfile"
  run_in "$REPO" "$RELOCK" --pins Dockerfile
  assert_status 0 'the real digest of alpine:3.20'
  assert_out 'pins ok (1 checked)' 'the summary'
  printf 'FROM alpine:3.20@%s\nRUN true\n' "$N1" >"$REPO/Dockerfile"
  run_in "$REPO" "$RELOCK" --pins Dockerfile
  assert_status 1 'a wrong digest'
  assert_out "Dockerfile:1: alpine:3.20: the tag is $digest, not the pinned $N1" 'the real answer is named'
  run_in "$REPO" "$RELOCK" --pins Dockerfile --fix
  assert_status 0 '--fix'
  assert_same_file "$REPO/Dockerfile" <(printf 'FROM alpine:3.20@%s\nRUN true\n' "$digest") 'the digest is rewritten'
  printf 'FROM alpine:no-such-tag-9.9@%s\n' "$N1" >"$REPO/Dockerfile"
  run_in "$REPO" "$RELOCK" --pins Dockerfile
  assert_status 1 'a tag that does not exist'
  assert_out 'alpine:no-such-tag-9.9: not found' 'names the image'
}

test_case 'actions: matching pins pass; @v4, bare SHAs, local and commented-out uses are not checked' actions_matching_pins_pass
test_case 'actions: a reusable workflow path is not part of the repo' actions_reusable_workflow_paths_resolve_to_the_repo
test_case 'actions: a SHA that is not its tag'"'"'s exits 1 naming file:line and both SHAs' actions_mismatch_names_file_line_and_both_shas
test_case 'actions: --fix rewrites the SHA and keeps the comment' actions_fix_rewrites_the_sha_and_keeps_the_comment
test_case 'actions: a tag that does not exist exits 1' actions_unknown_tag_is_a_problem_not_a_crash
test_case 'actions: gh failing or missing exits 2' actions_cannot_check_exits_2
test_case 'docker: FROM, compose, CI image and services, k8s are found; one inspect per image:tag' docker_finds_every_reference_form
test_case 'docker: a digest that is not its tag'"'"'s exits 1 naming file:line; a platform digest passes' docker_mismatch_names_file_line_and_both_digests
test_case 'docker: --fix rewrites the digest and keeps quotes and comments' docker_fix_rewrites_the_digest_and_keeps_the_rest
test_case 'docker: a tag that does not exist exits 1' docker_unknown_tag_is_a_problem_not_a_crash
test_case 'docker: docker failing or missing exits 2' docker_cannot_check_exits_2
test_case '--list shows actions, docker, gitlab and runtime with their patterns' adapters_are_listed_with_their_patterns
test_case 'GitLab CI, runtime pins, Dockerfiles and workflows are manifest-only in relock mode' manifest_only_files_exit_2_in_relock_mode
test_case 'GitLab and runtime files have no pins of their own' gitlab_and_runtime_files_have_no_pins_of_their_own
live_case 'live: gh checks a real SHA pin of actions/checkout' live_gh_checks_a_real_action_pin gh
live_case 'live: docker checks a real digest of alpine:3.20' live_docker_checks_a_real_image_digest docker
finish
