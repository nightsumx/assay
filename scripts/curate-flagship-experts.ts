#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { AppSpec, ExpertProfile } from '../src/schema/types.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');

const NOTES_EXPERTS: Record<string, ExpertProfile> = {
  markedit: {
    summary: 'Ultra-light native Swift/CodeMirror 6 Markdown editor on plain files; fastest native choice for huge single .md files.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'native-100k-plus',
      'keyboard-ergonomics': 'vim-full-keyboard',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'css-scripts',
    },
  },
  fsnotes: {
    summary: 'Native Swift/AppKit plain-text note manager built for instant keyboard search and Git/iCloud folders.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'markdown-fidelity': 'standard-md',
      'large-file-scale': 'native-100k-plus',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'minimal-closed',
    },
  },
  macdown: {
    summary: 'Classic minimal native split-pane Markdown editor; lightweight and offline but lightly maintained.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'basic-shortcuts',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'css-scripts',
    },
  },
  typora: {
    summary: 'Native macOS wrapper with seamless inline WYSIWYG Markdown, LaTeX, Mermaid, and clean PDF export for one-time buyout.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'css-scripts',
    },
  },
  obsidian: {
    summary: 'Local-first plain Markdown vault with unmatched plugin ecosystem and Vim mode; trades Electron disk/RAM overhead.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'vim-full-keyboard',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'plugin-ecosystem',
    },
  },
  logseq: {
    summary: 'Open-source local-first outliner and knowledge graph on Markdown/Org files; strong backlinks, heavier on huge files.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'standard-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'vim-full-keyboard',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'plugin-ecosystem',
    },
  },
  zettlr: {
    summary: 'Open-source academic Markdown editor with Zotero/BibTeX citations and Pandoc export on plain local files.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'vim-full-keyboard',
      'sync-ownership': 'byo-files-git-icloud',
      extensibility: 'css-scripts',
    },
  },
  joplin: {
    summary: 'Open-source E2EE notebook with Markdown + WebDAV/S3 sync; stores notes in local SQLite rather than raw folder trees.',
    lockIn: { storageFormat: 'local-db-open', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'vim-full-keyboard',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'plugin-ecosystem',
    },
  },
  siyuan: {
    summary: 'Open-source local-first block-based PKM with strong Chinese search and self-hosted sync; stores JSON blocks, not raw .md.',
    lockIn: { storageFormat: 'local-db-open', exportPortability: 'partial-export', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'markdown-fidelity': 'full-gfm-math',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'plugin-ecosystem',
    },
  },
  anytype: {
    summary: 'Local-first E2EE object/block workspace with P2P sync; zero vendor server dependency but proprietary block schema.',
    lockIn: { storageFormat: 'local-db-proprietary', exportPortability: 'partial-export', accountRequired: false, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'minimal-closed',
    },
  },
  appflowy: {
    summary: 'Open-source Flutter alternative to Notion with local SQLite and self-hosting; still heavier than native Markdown tools.',
    lockIn: { storageFormat: 'local-db-open', exportPortability: 'partial-export', accountRequired: false, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'minimal-closed',
    },
  },
  affine: {
    summary: 'Open-source local-first doc + whiteboard canvas (Notion + Miro hybrid); heavy Electron shell with telemetry.',
    lockIn: { storageFormat: 'local-db-open', exportPortability: 'partial-export', accountRequired: false, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'minimal-closed',
    },
  },
  'apple-notes': {
    summary: 'Built-in native macOS notes with instant startup and iCloud sync; weak Markdown support and Apple ecosystem lock-in.',
    lockIn: { storageFormat: 'local-db-proprietary', exportPortability: 'partial-export', accountRequired: false, fundingModel: 'public-corp' },
    rubric: {
      'markdown-fidelity': 'proprietary-blocks',
      'large-file-scale': 'native-100k-plus',
      'keyboard-ergonomics': 'basic-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'minimal-closed',
    },
  },
  craft: {
    summary: 'Polished Catalyst document app with strong visual layout and local cache; proprietary block format and subscription upsell.',
    lockIn: { storageFormat: 'local-db-proprietary', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'minimal-closed',
    },
  },
  notion: {
    summary: 'Industry-standard cloud relational wiki and team workspace; high lock-in, mandatory cloud account, sluggish offline.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'cloud-paginated',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'plugin-ecosystem',
    },
  },
  capacities: {
    summary: 'Object-based cloud PKM with daily notes and backlinks; requires account and vendor cloud with subscription tiers.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'cloud-paginated',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'minimal-closed',
    },
  },
  heptabase: {
    summary: 'Visual whiteboard card PKM for deep research; strong spatial thinking, subscription-only with Electron overhead.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'standard-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'minimal-closed',
    },
  },
  remnote: {
    summary: 'Outliner with built-in spaced-repetition flashcards; cloud-centric Electron bundle with high disk footprint and telemetry.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'partial-md',
      'large-file-scale': 'sluggish-large',
      'keyboard-ergonomics': 'rich-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'plugin-ecosystem',
    },
  },
  simplenote: {
    summary: 'Minimal cross-platform plain-text sync notes; free but Electron-heavy (600+ MB) with mandatory account and telemetry.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'vc-backed' },
    rubric: {
      'markdown-fidelity': 'standard-md',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'basic-shortcuts',
      'sync-ownership': 'vendor-cloud',
      extensibility: 'minimal-closed',
    },
  },
  'standard-notes': {
    summary: 'Audited E2EE cross-platform notes with strong privacy stance; expensive $90/yr tier unlocks Markdown/code editors.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'public-corp' },
    rubric: {
      'markdown-fidelity': 'standard-md',
      'large-file-scale': 'virtualized-10k',
      'keyboard-ergonomics': 'basic-shortcuts',
      'sync-ownership': 'e2ee-optional',
      extensibility: 'plugin-ecosystem',
    },
  },
};

const SCREEN_CAPTURE_EXPERTS: Record<string, ExpertProfile> = {
  flick: {
    summary: 'Pure native Swift/Metal/Rust 3.9 MB daemon: 2-step zero-chrome capture, scrolling stitch, offline OCR + in-place translate, RDO PNG/GIF/MP4.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'rdo-optimal',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'full-ocr-translate',
      'privacy-locality': '100-offline-local',
    },
  },
  shottr: {
    summary: 'Ultra-fast native 6.9 MB screenshot & scrolling tool with offline OCR and pixel ruler; lacks video/GIF recording.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'full-markup-ocr',
      'privacy-locality': '100-offline-local',
    },
  },
  'cleanshot-x': {
    summary: 'Mature native all-in-one capture & recording suite with polished HUD and scrolling capture; optional CleanShot Cloud.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'full-markup-ocr',
      'privacy-locality': 'local-optional-cloud',
    },
  },
  'apple-screenshot': {
    summary: 'Built-in zero-install macOS capture & basic screen recording; no scrolling capture, mosaic redaction, or GIF export.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'public-corp' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'heavy-raw',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'basic-markup',
      'privacy-locality': '100-offline-local',
    },
  },
  pixpin: {
    summary: 'Feature-rich Qt screenshot, pin, scrolling, OCR, and GIF tool popular in China; 322 MB Qt bundle with larger RAM footprint.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'qt-native-cpp',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'full-markup-ocr',
      'privacy-locality': '100-offline-local',
    },
  },
  snipaste: {
    summary: 'Classic Qt screenshot & desktop pin tool with crisp markup; no scrolling capture, OCR, or screen recording.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'qt-native-cpp',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'basic-markup',
      'privacy-locality': '100-offline-local',
    },
  },
  flameshot: {
    summary: 'Open-source cross-platform Qt screenshot annotator; reliable offline markup but lacks scrolling capture, OCR, and recording.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'capture-engine': 'qt-native-cpp',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'basic-markup',
      'privacy-locality': '100-offline-local',
    },
  },
  'screen-studio': {
    summary: 'Auto-zoom demo video studio for marketing screencasts; heavy 641 MB Electron app, 272 MB idle RAM, subscription pricing.',
    lockIn: { storageFormat: 'local-db-proprietary', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'electron-web',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'record-only',
      'privacy-locality': 'local-optional-cloud',
    },
  },
  loom: {
    summary: 'Cloud-hosted async video messaging recorder; massive 825 MB Electron bundle requiring account and cloud upload.',
    lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'public-corp' },
    rubric: {
      'capture-engine': 'electron-web',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'record-only',
      'privacy-locality': 'cloud-centric',
    },
  },
  cap: {
    summary: 'Open-source Loom alternative with local + cloud sharing; focuses on video recording rather than quick screenshot workflows.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'record-only',
      'privacy-locality': 'local-optional-cloud',
    },
  },
  kap: {
    summary: 'Open-source Electron GIF/MP4 screen recorder with plugin exports; 323 MB bundle with telemetry SDK.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'capture-engine': 'electron-web',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'record-only',
      'privacy-locality': '100-offline-local',
    },
  },
  obs: {
    summary: 'Industry-standard open-source streaming & multi-scene recorder; 480 MB studio powerhouse, overkill for quick screenshots.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'record-only',
      'privacy-locality': '100-offline-local',
    },
  },
  licecap: {
    summary: 'Tiny 2.1 MB open-source direct-to-GIF recorder; ultra-minimal but dated UI with no screenshot or MP4 editing.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'record-only',
      'privacy-locality': '100-offline-local',
    },
  },
  gifox: {
    summary: 'Native GIF/video menu-bar recorder with compression controls; ships 2 static telemetry SDKs.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'rdo-optimal',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'record-only',
      'privacy-locality': 'local-optional-cloud',
    },
  },
  presentify: {
    summary: 'Lightweight 12.8 MB native screen drawing & cursor highlight tool for presentations; not a full capture/recording suite.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'zero-chrome-instant',
      'annotation-depth': 'basic-markup',
      'privacy-locality': '100-offline-local',
    },
  },
  screenflare: {
    summary: 'Compact 16.1 MB native macOS screen recorder with smooth zoom effects; recording-focused.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'record-only',
      'privacy-locality': '100-offline-local',
    },
  },
  screenflick: {
    summary: 'Veteran native 60fps macOS screen recorder with keystroke overlay and trim; dedicated to video capture.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-sck-metal',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'record-only',
      'privacy-locality': '100-offline-local',
    },
  },
  snagit: {
    summary: 'Enterprise capture & documentation suite with templates; heavy 447 MB install and recurring subscription.',
    lockIn: { storageFormat: 'local-db-proprietary', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'public-corp' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'studio-heavy',
      'annotation-depth': 'full-markup-ocr',
      'privacy-locality': 'local-optional-cloud',
    },
  },
  xnapper: {
    summary: 'Lightweight 14.1 MB native screenshot beautifier with auto-balance backdrops and OCR; no video recording.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'full-markup-ocr',
      'privacy-locality': '100-offline-local',
    },
  },
  dropshare: {
    summary: 'Native screenshot & file uploader supporting BYO S3/R2/SCP storage; focuses on instant link sharing.',
    lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
    rubric: {
      'capture-engine': 'native-avfoundation',
      'compression-rdo': 'standard-codec',
      'workflow-friction': 'hud-balanced',
      'annotation-depth': 'basic-markup',
      'privacy-locality': 'local-optional-cloud',
    },
  },
};

const AI_WORKBENCH_SPECS: AppSpec[] = [
  {
    id: 't3-code',
    category: 'ai-coding-agents',
    name: 'T3 Code',
    developer: 'Ping Labs',
    website: 'https://t3.codes/',
    pricing: 'free-oss',
    priceNote: 'Free (MIT)',
    openSource: true,
    install: { brewCask: 't3-code', localPaths: ['/Applications/T3 Code (Beta).app', '/Applications/T3 Code.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source minimal GUI workbench orchestrating local Claude Code & Codex CLI agents with Git worktree isolation and clean diff review.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'filo',
    category: 'ai-coding-agents',
    name: 'Filo',
    developer: 'Nightsum',
    website: 'https://github.com/nightsumx',
    pricing: 'freemium',
    priceNote: 'Local BYOK / Multi-Agent',
    openSource: false,
    install: { localPaths: ['/Applications/Filo.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Multi-agent desktop workbench uniting Claude Code, Codex, Pi, and Antigravity with parallel Git worktrees, routines, and built-in browser/diff.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'indie-bootstrapped' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'conductor',
    category: 'ai-coding-agents',
    name: 'Conductor',
    developer: 'Melty Labs',
    website: 'https://conductor.build/',
    pricing: 'freemium',
    priceNote: 'Free / Pro',
    openSource: false,
    install: { brewCask: 'conductor', localPaths: ['/Applications/Conductor.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Native macOS orchestrator for running parallel Claude Code & Codex agents in isolated Git worktrees with PR diff review.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'cmux',
    category: 'ai-coding-agents',
    name: 'cmux',
    developer: 'cmux',
    website: 'https://www.cmux.dev/',
    pricing: 'free-oss',
    priceNote: 'Free (OSS)',
    openSource: true,
    install: { brewCask: 'cmux', localPaths: ['/Applications/cmux.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Native Swift/Ghostty GPU terminal multiplexer purpose-built for parallel CLI coding agents with vertical tabs and completion alerts.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
      rubric: {
        'workbench-type': 'terminal-agent-mux',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'chat-log-only',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'zed',
    category: 'ai-coding-agents',
    name: 'Zed',
    developer: 'Zed Industries',
    website: 'https://zed.dev/',
    pricing: 'free-oss',
    priceNote: 'OSS / Pro AI',
    openSource: true,
    install: { brewCask: 'zed', localPaths: ['/Applications/Zed.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Native Rust GPUI editor with built-in Agent Panel, MCP, external ACP coding agents, and instant latency on huge repos.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'cursor',
    category: 'ai-coding-agents',
    name: 'Cursor',
    developer: 'Anysphere',
    website: 'https://www.cursor.com/',
    pricing: 'freemium',
    priceNote: 'Free / $20/mo',
    openSource: false,
    install: { brewCask: 'grok-build-app', localPaths: ['/Applications/Cursor.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Flagship VS Code-based agentic IDE with background/worktree agents, Tab autocomplete, and inline diff checkpoints; heavy Electron footprint.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'byok-models',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'opencode-desktop',
    category: 'ai-coding-agents',
    name: 'OpenCode',
    developer: 'SST / Anomaly',
    website: 'https://opencode.ai/',
    pricing: 'free-oss',
    priceNote: 'Free (MIT)',
    openSource: true,
    install: { brewCask: 'opencode-desktop', localPaths: ['/Applications/OpenCode.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source provider-agnostic coding agent desktop client supporting 75+ LLM providers, LSP integration, and local sessions.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'claude',
    category: 'ai-coding-agents',
    name: 'Claude Desktop',
    developer: 'Anthropic',
    website: 'https://claude.com/download',
    pricing: 'freemium',
    priceNote: 'Free / $20/mo',
    openSource: false,
    install: { brewCask: 'claude', localPaths: ['/Applications/Claude.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Official Anthropic desktop shell with Claude Code sessions, Cowork, and first-class MCP; Electron 1+ GB bundle locked to Claude.',
      lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'desktop-ai-shell',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'antigravity',
    category: 'ai-coding-agents',
    name: 'Google Antigravity',
    developer: 'Google',
    website: 'https://antigravity.google/product/antigravity-2',
    pricing: 'freemium',
    priceNote: 'Free / Google AI',
    openSource: false,
    install: { brewCask: 'antigravity', localPaths: ['/Applications/Antigravity.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Google agent-first IDE and multi-agent mission control with browser subagent, artifacts, and parallel workspace execution.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'public-corp' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'devin-desktop',
    category: 'ai-coding-agents',
    name: 'Devin Desktop',
    developer: 'Cognition',
    website: 'https://devin.ai/desktop',
    pricing: 'freemium',
    priceNote: 'Free / Subscription',
    openSource: false,
    install: { brewCask: 'devin-desktop' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Cognition agentic IDE (successor to Windsurf) combining Cascade edits with autonomous agent command center; 1.1 GB Electron bundle.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'kiro',
    category: 'ai-coding-agents',
    name: 'Kiro',
    developer: 'AWS',
    website: 'https://kiro.dev/',
    pricing: 'freemium',
    priceNote: 'Free / Pro',
    openSource: false,
    install: { brewCask: 'kiro' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'AWS spec-driven agentic IDE turning requirements into structured tasks, hooks, and diffs on a VS Code Electron base.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'public-corp' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'trae',
    category: 'ai-coding-agents',
    name: 'Trae',
    developer: 'ByteDance',
    website: 'https://www.trae.ai/',
    pricing: 'freemium',
    priceNote: 'Free / Pro',
    openSource: false,
    install: { brewCask: 'trae' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'ByteDance VS Code-forked AI IDE with Builder multi-file agent mode and MCP; heavy Electron footprint with cloud account.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'public-corp' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'single-workspace',
        'provider-freedom': 'byok-models',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'void',
    category: 'ai-coding-agents',
    name: 'Void',
    developer: 'Voideditor',
    website: 'https://voideditor.com/',
    pricing: 'free-oss',
    priceNote: 'Free (Apache-2.0)',
    openSource: true,
    install: { brewCask: 'void' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source Cursor alternative on VS Code with direct BYOK and local Ollama/vLLM routing; zero forced cloud proxy.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
      rubric: {
        'workbench-type': 'agentic-ide',
        'worktree-isolation': 'single-workspace',
        'provider-freedom': 'byok-models',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'cline-app',
    category: 'ai-coding-agents',
    name: 'Cline',
    developer: 'Cline',
    website: 'https://cline.bot/',
    pricing: 'free-oss',
    priceNote: 'Free (OSS)',
    openSource: true,
    install: { brewCask: 'cline-app' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source autonomous coding agent desktop app with explicit approval diffs, MCP tools, and unrestricted BYOK providers.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'byok-models',
        'diff-review': 'inline-hunk-revert',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'capy',
    category: 'ai-coding-agents',
    name: 'Capy',
    developer: 'Capy',
    website: 'https://capy.ai/',
    pricing: 'freemium',
    priceNote: 'Free / Pro',
    openSource: false,
    install: { brewCask: 'capy', localPaths: ['/Applications/Capy.app'] },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Desktop control plane for launching parallel coding agent tasks with diff review and workspace tabs.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'warp',
    category: 'ai-coding-agents',
    name: 'Warp',
    developer: 'Warp',
    website: 'https://www.warp.dev/terminal',
    pricing: 'freemium',
    priceNote: 'Free / $15/mo',
    openSource: false,
    install: { brewCask: 'warp' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Native Rust GPU terminal evolved into an agentic development environment; fast rendering but account-gated AI credits.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'terminal-agent-mux',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'agent-orchestrator',
    category: 'ai-coding-agents',
    name: 'Agent Orchestrator',
    developer: 'Orchestrator',
    website: 'https://orchestrator.inc/',
    pricing: 'free-oss',
    priceNote: 'Free (OSS)',
    openSource: true,
    install: { brewCask: 'agent-orchestrator' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source Electron dashboard coordinating multiple local coding agents in parallel branches with status tracking.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'oss-community' },
      rubric: {
        'workbench-type': 'multi-agent-orchestrator',
        'worktree-isolation': 'native-worktree',
        'provider-freedom': 'multi-agent-byok',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'standard-ide',
      },
    },
  },
  {
    id: 'craft-agents',
    category: 'ai-coding-agents',
    name: 'Craft Agents',
    developer: 'Craft',
    website: 'https://agents.craft.do/',
    pricing: 'free-oss',
    priceNote: 'Free (OSS)',
    openSource: true,
    install: { brewCask: 'craft-agents' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: true, terminal_run: true },
    expert: {
      summary: 'Open-source desktop agent workspace connecting local tools, files, and MCP sources with structured session management.',
      lockIn: { storageFormat: 'plain-files', exportPortability: 'lossless-standard', accountRequired: false, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'desktop-ai-shell',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'byok-models',
        'diff-review': 'chat-log-only',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'amp-app',
    category: 'ai-coding-agents',
    name: 'Amp',
    developer: 'Sourcegraph',
    website: 'https://ampcode.com/app',
    pricing: 'freemium',
    priceNote: 'Pay-as-you-go',
    openSource: false,
    install: { brewCask: 'amp-app' },
    capabilities: { multi_file_edit: true, mcp_support: true, byok: false, terminal_run: true },
    expert: {
      summary: 'Lightweight 32.7 MB native desktop companion for Sourcegraph Amp coding agent threads; opinionated model routing.',
      lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'desktop-ai-shell',
        'worktree-isolation': 'branch-manual',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'side-by-side-diff',
        'keyboard-flow': 'command-palette-first',
      },
    },
  },
  {
    id: 'replit',
    category: 'ai-coding-agents',
    name: 'Replit',
    developer: 'Replit',
    website: 'https://replit.com/',
    pricing: 'freemium',
    priceNote: 'Free / $20/mo',
    openSource: false,
    install: { brewCask: 'replit' },
    capabilities: { multi_file_edit: true, mcp_support: false, byok: false, terminal_run: true },
    expert: {
      summary: 'Cloud-hosted full-stack AI app builder wrapped in an Electron desktop shell; strong zero-setup deploy, high cloud lock-in.',
      lockIn: { storageFormat: 'cloud-first', exportPortability: 'partial-export', accountRequired: true, fundingModel: 'vc-backed' },
      rubric: {
        'workbench-type': 'desktop-ai-shell',
        'worktree-isolation': 'single-workspace',
        'provider-freedom': 'vendor-locked',
        'diff-review': 'chat-log-only',
        'keyboard-flow': 'mouse-driven',
      },
    },
  },
];

const STALE_AI_AGENT_IDS = [
  'adrafinil',
  'antigravity-ide',
  'atlas-app',
  'bb',
  'browseros',
  'calyx',
  'cc-switch',
  'clawd-on-desk',
  'cloudroom',
  'codexbar',
  'context',
  'copilot-money',
];

async function enrichCategory(categoryId: string, experts: Record<string, ExpertProfile>): Promise<number> {
  let updated = 0;
  for (const [appId, expert] of Object.entries(experts)) {
    const filePath = join(REPO_ROOT, 'apps', categoryId, `${appId}.yaml`);
    if (!existsSync(filePath)) {
      throw new Error(`Missing expected YAML: ${filePath}`);
    }
    const spec = parseYaml(await readFile(filePath, 'utf8')) as AppSpec;
    spec.expert = expert;
    // Also attach localPaths for locally installed apps to accelerate read-only host X-Ray & VM VirtioFS probing.
    if (categoryId === 'notes' && appId === 'obsidian') {
      spec.install.localPaths = Array.from(new Set([...(spec.install.localPaths ?? []), '/Applications/Obsidian.app']));
    }
    if (categoryId === 'notes' && appId === 'typora') {
      spec.install.localPaths = Array.from(new Set([...(spec.install.localPaths ?? []), '/Applications/Typora.app']));
    }
    await writeFile(filePath, stringifyYaml(spec, { lineWidth: 110 }), 'utf8');
    updated++;
  }
  return updated;
}

async function rewriteAiWorkbenches(): Promise<number> {
  for (const staleId of STALE_AI_AGENT_IDS) {
    await rm(join(REPO_ROOT, 'apps', 'ai-coding-agents', `${staleId}.yaml`), { force: true });
    await rm(join(REPO_ROOT, 'results', 'ai-coding-agents', `${staleId}.json`), { force: true });
  }
  for (const spec of AI_WORKBENCH_SPECS) {
    const filePath = join(REPO_ROOT, 'apps', 'ai-coding-agents', `${spec.id}.yaml`);
    await writeFile(filePath, stringifyYaml(spec, { lineWidth: 110 }), 'utf8');
  }
  return AI_WORKBENCH_SPECS.length;
}

async function main() {
  const n1 = await enrichCategory('notes', NOTES_EXPERTS);
  const n2 = await enrichCategory('screen-capture', SCREEN_CAPTURE_EXPERTS);
  const n3 = await rewriteAiWorkbenches();
  console.log(`Enriched flagship categories: notes=${n1}, screen-capture=${n2}, ai-coding-agents=${n3}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
