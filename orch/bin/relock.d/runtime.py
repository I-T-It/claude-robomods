"""Runtime version pins: .nvmrc, .node-version, .tool-versions, .python-version, rust-toolchain and rust-toolchain.toml.
Manifest-only, with no pin check: they pin a version, not a hash that has to agree with a tag.

relock mode exits 2 "manifest-only: resolve by hand"; a runtime pinned to different versions on the two sides stops the
merge. The `go` directive of go.mod is a runtime pin too, but go.mod belongs to the go adapter, which takes the higher
version when both sides changed it (SAME_PIN = 'max'), so it is not listed here.
"""

NAME = 'runtime'
LOCKS = []
MANIFESTS = ['.nvmrc', '.node-version', '.tool-versions', '.python-version', 'rust-toolchain', 'rust-toolchain.toml']
PINS = []
