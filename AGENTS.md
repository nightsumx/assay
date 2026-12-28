# Assay — Product Contract & Agent Instructions (Sum Style)

## 1. Essence & Single Atomic Trunk
- **Essence**: **5 秒选出同类最轻、最干净、最好用的软件，1 秒装好。**
- **Single Atomic Trunk**: `Search / Pick Category → Compare Hard Physical Metrics → Inline X-Ray Drill-Down → 1-Click Install`. Everything else (Pareto plot, pending queue, methodology) stays secondary / on-demand — never steal above-the-fold attention with marketing copy or decorative chrome.
- **80/20 Architecture**:
  - **80% Universal Engine**: One automated probe pipeline measures every app on identical hardware metrics: disk weight (logical/physical bytes + file count), runtime stack (`Native Swift/AppKit/Rust` vs `Electron/Chromium/Qt/Tauri/JVM`), CPU architecture, signing/hardened/sandbox status, static telemetry SDK scan (strictly separated from auto-updaters like `Sparkle`/`Squirrel`), plus ephemeral Tart VM runtime probes (cold start ms, idle `phys_footprint` RAM, idle wakeups, live outbound domains).
  - **20% Category Model**: Each category adds only 1–2 decisive domain metrics + an objective binary capability matrix (Yes/No — never subjective star ratings) + mathematical Pareto dominance.
- **Rollout Discipline (Needle First)**: Wave 1 = 1 category (`screen-capture`) beaten to perfection → Wave 2 = 5 core macOS categories → Wave 3 = open community PR flywheel to scale toward Top 100.

## 2. Sum Style UI & Copy Guardrails
- **Flat, borderless, background-tinted zones**: Partition via subtle surface contrast, not card borders or pill clutter.
- **Dark obsidian default + identical-layout light mode**: Switch colors only, never layout. WebStorm-grade restraint and high information density.
- **Zero visual noise**: No blue focus outlines on inputs; no loud red-filled error/warning pills (use restrained text tones); no high-saturation bright blue link walls; icons and text strictly vertically aligned.
- **Collapsed by default, drill down in-place**: Main table gives scannable single-line metrics; clicking a row expands its full X-Ray audit inline without modal popups or context switches.
- **Reader-first copy**: Short sentences, direct facts ("what / why / how"), zero self-congratulatory hype or AI filler.

## 3. Anti-Gaming, Honesty & Process Safety
- **Zero fabricated data**: Every number in `results/` must come from a real probe execution with timestamp and host/VM metadata. Unmeasured metrics remain `null`.
- **Zero paid rankings / zero opaque scores**: Show raw physical numbers and exact Pareto dominance.
- **Hard timeouts everywhere**: Test suite timeout is locked in `bunfig.toml` (`60000ms`), and every external VM/SSH/process command enforces explicit timeout bounds.
- **Never kill user desktop apps**: Host mode (`--local-static`) is 100% read-only. Live launch / memory / network probes run exclusively inside throwaway APFS-cloned Tart VMs (`--vm`). Never use `pkill`, `killall`, `kill -1`, or `kill 0`.

## 4. Commands
```bash
bun run typecheck                             # Strict TypeScript check
bun test                                      # Unit + real bundle X-ray tests
bun run assay inspect /Applications/Foo.app   # Read-only .app X-ray
bun run assay validate                        # Validate all category & app YAML specs
bun run assay run screen-capture --local-static
bun run assay run screen-capture --vm         # Throwaway Tart macOS VM benchmark
bun run assay build-site                      # Emit static site into dist/
```
