# AGENTS.md

Release checklist for this Cortico World extension. How to write one:
[docs/worlds.md](https://github.com/Pal-AI-Lab/Cortico/blob/main/docs/worlds.md) and [docs/extensions.md](https://github.com/Pal-AI-Lab/Cortico/blob/main/docs/extensions.md).
`pnpm describe:extension <dir>` and `pnpm check:extension <dir>` run from the root of a Cortico
checkout; `<dir>` is this package's directory.

- [ ] **Contract version**: `cortico.api` equals the world version on the `Contracts:` line that
  `check:extension` prints (world v6). A package with any other value does not load.
- [ ] **Self-description**: after changing tools, event types or the env prompt, run `pnpm describe:extension <dir>`.
  `cortico.describe` names the written file and `files` ships it. This package declares 12 `display_*`
  tools, 0 events and 1 env prompt (`worlds.virtual-screen.envPrompt`).
- [ ] **Tags**: `cortico.tags` lists every tag in [TAGS.md](https://github.com/Pal-AI-Lab/cortico-extensions/blob/main/TAGS.md) whose "when"
  fits, notice and warning tags included. This package declares `computer-use`, `external-setup`,
  `sensitive-data`, `unsafe` and `experimental` (multi-display / virtual-display paths are not yet
  verified on real hardware; only a single-display read-only smoke test was run).
- [ ] **CHANGELOG.md** has a `## <version>` section for the version being published.
- [ ] **`os`**: set the npm `os` field when the package runs only on some platforms. This package
  uses Win32 (koffi: GDI capture, EnumWindows/DWM, PostMessageW, SendInput) so it sets `os: ["win32"]`.
- [ ] **Dependencies**: runtime dependencies are only `koffi` (MIT) and `jpeg-js` (BSD-3-Clause);
  `pnpm-workspace.yaml` allows both build scripts (`esbuild`, `koffi`). Do not add new scripts to
  `package.json` beyond `test` and `typecheck`.
- [ ] **`pnpm typecheck` and `pnpm test`** pass inside the package directory. Tests use the offline
  fake engine (`tests/helpers/fake-engine.ts`) and never load koffi or touch real displays.
- [ ] **Engine child process**: `src/engine-child.ts` must not import any `cortico/*`; koffi is
  loaded only inside `src/engine-win32.ts`, which is dynamically imported by the child. `stop()`
  closes the child well within the host's 20s stop window (SIGTERM, then SIGKILL after 1.5s).
- [ ] **`pnpm check:extension <dir>`** passes. Its "Before publishing" section reports the items
  above for this package.
- [ ] **Requests to the maintainers** (tag changes, certification, a replacement package, appeals)
  are issues in [Pal-AI-Lab/cortico-extensions](https://github.com/Pal-AI-Lab/cortico-extensions), in the plain-text format that
  `check:extension` prints and the [README](https://github.com/Pal-AI-Lab/cortico-extensions#readme) describes.
