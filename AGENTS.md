# Assay — Product Contract & Agent Instructions

## 1. Essence & Two-Layer Architecture
- **Essence**: **Empirical Ground-Truth Engine + Domain-Expert Rubrics + Grounded AI Software Recall** — 5 秒看穿 macOS 软件真实包体积、技术栈、遥测与锁死风险，1 句话召回最适合你的软件，1 秒装好。
- **Live Site**: `https://assay.flowsrun.com` (Cloudflare Workers Assets, `wrangler.jsonc`).
- **Layer 1 — Automated Physical Ground Truth (100 Categories / 2,000 Apps)**:
  - **Static `.app` X-Ray (`src/probes/bundle.ts`)**: Logical/physical disk size, file count, runtime stack (`native-swift-objc`, `native-rust`, `tauri`, `qt`, `electron`, `chromium-cef`, `gecko`, `jvm`, `dotnet`, `flutter`, `catalyst`), CPU architecture, signing/hardened/sandbox status, and static telemetry SDK scan (strictly separated from auto-updaters like `Sparkle`/`Squirrel`).
  - **Native Icon Pipeline (`src/probes/icon.ts`)**: Tier-1 extracts real 64×64 WebP icons directly from `.app` bundles (`.icns` / `Assets.car` / non-generic `NSWorkspace`), writing via temp file + atomic `rename()` so failed upgrades never delete existing icons; Tier-2 falls back to official site / GitHub avatars only when native extraction is unavailable.
  - **Archive Fetcher (`src/probes/fetch.ts`)**: Zero-copy mount/extract over Homebrew cask URLs with 6h cask index TTL, nested `.dmg`/`.pkg` inside `.zip`/`.tar.*`, `.7z` (`bsdtar`), Apache `closer.lua` direct download rewrite, and 403 Safari UA fallback.
  - **Dynamic VM Probes (`src/probes/vm.ts`)**: Cold start latency, idle `phys_footprint` RAM, idle wakeups, and live outbound domains measured exclusively inside throwaway APFS-cloned Tart macOS VMs (`assay-ephem-*`).
- **Layer 2 — Domain-Expert Rubrics, Lock-in Risk & Unified AI Recall**:
  - **Deep-Audited Flagship Categories (`deepBenchmarked: true`)**: Currently `notes`, `screen-capture`, and `ai-coding-agents` (20/20 apps each). Each adds 5 verifiable enum expert dimensions (`expertDimensions` on category YAML, `expert.rubric` on app YAML) + deterministic structural lock-in assessment (`src/scoring/lockin.ts`: computed purely from `storageFormat`, `exportPortability`, `accountRequired`, `fundingModel`, `pricing`, and `openSource` — never subjective stars or fabricated probabilities).
  - **Unified Grounded Recall (`src/recall/engine.ts`, `src/mcp/server.ts`)**: Feeds the exact same verified truth records to both humans (Web **Ask Assay** bar with bilingual ZH/EN constraint parsing, pass/partial/fail evidence cards, `Copy Pure Context for AI`, and optional browser-local `BYOK LLM`) and external AI agents (`assay ask`, zero-dep stdio MCP server `assay mcp`, `dist/kb-expert.json`, `dist/llms.txt`).

## 2. Sum Style UI & Engineering Guardrails
- **Fresh light mode default + identical-layout dark toggle**: Crisp high-density light surface by default, switching palette only in dark mode. Flat, borderless, background-tinted zones; no marketing hero bloat or pill clutter.
- **Collapsed by default, inline X-Ray**: Main table stays scannable in a single line; clicking a row expands full X-Ray + Expert Audit + Lock-in Risk inline (no modal popups).
- **Tight static payload**: `tests/registry.test.ts` guards `dist/index.html` size (`< 100 KB`) and parses inline JS via `new Function` to catch syntax regressions at test time.
- **Zero fabricated data / zero paid rankings**: Every number in `results/` must come from real probe execution with timestamp and host/VM metadata. Unmeasured metrics stay `null`. Dead upstream casks stay unmeasured rather than faked.
- **Strict schema enforcement**: Every app in a `deepBenchmarked: true` category must pass `bun run assay validate` with valid enum rubric values and complete `expert.lockIn`.
- **Process, VM & focus safety**:
  - Host static scans (`--local-static`) are 100% read-only. Never mutate or kill user desktop apps.
  - Ephemeral Tart VMs (`assay-ephem-*`) must always be stopped and deleted on exit.
  - Test timeout is locked in `bunfig.toml` (`60000ms`); all external commands enforce explicit timeouts.
  - Never use `pkill`, `killall`, `kill -1`, or `kill 0`. Keep any browser checks strictly headless (`--headless=new`).

## 3. Codebase Map
- `categories/*.yaml` & `apps/<category>/*.yaml`: Source-of-truth specs for 100 categories and 2,000 apps.
- `results/<category>/<app>.json`: Real static + optional Tart VM probe reports.
- `assets/icons/*.webp`: Verified 64×64 WebP app icons copied into `dist/icons/`.
- `src/schema/types.ts` & `src/registry/loader.ts`: Core types, YAML loader, strict validator.
- `src/probes/`: `bundle.ts` (static X-Ray), `fetch.ts` (cask archive extraction), `icon.ts` (native + site icon pipeline), `vm.ts` (ephemeral Tart VM), `runtime.ts`.
- `src/scoring/`: `pareto.ts` (mathematical Pareto dominance), `lockin.ts` (deterministic lock-in risk).
- `src/recall/engine.ts` & `src/mcp/server.ts`: Bilingual constraint recall engine + JSON-RPC 2.0 stdio MCP server.
- `src/site/generate.ts`: Static site + `index.json` + `cat/<id>.json` + `kb-expert.json` + `llms.txt` emitter.
- `src/cli.ts`: Unified CLI entrypoint (`inspect`, `validate`, `run`, `extract-icons`, `ask`, `mcp`, `build-site`).
- `.github/workflows/`: `xray-sweep.yml` (10-shard macOS static sweep), `extract-icons.yml` (10-shard native icon sweep).
- `tests/`: `bundle.test.ts`, `pareto.test.ts`, `registry.test.ts`, `recall.test.ts`.

## 4. Build, Verify & Deploy Commands
```bash
bun run typecheck                                        # Strict TypeScript check
bun test                                                 # Full test suite (Pareto, bundle, registry, recall, MCP)
bun run assay validate                                   # Strict schema + deepBenchmarked rubric validation
bun run assay inspect /Applications/Foo.app [--json]     # Read-only .app X-Ray (+ optional --icon-out=<file.webp>)
bun run assay run <category|all> [--fetch] [--vm]        # Static (+ optional Tart VM) assay + icons
bun run assay extract-icons [--shard=I/N] [--force]      # Harvest/upgrade native .app + Tier-2 site icons
bun run assay ask "<query>" [--cat=<id>] [--json|--prompt]  # Grounded AI constraint recall
bun run assay mcp                                        # Run stdio MCP server
bun run assay build-site                                 # Emit static site + AI feeds into dist/
bunx wrangler deploy                                     # Deploy dist/ to https://assay.flowsrun.com
```
