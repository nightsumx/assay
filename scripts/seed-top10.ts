#!/usr/bin/env bun
/**
 * Generates validated YAML specs for the Top 10 high-frequency macOS categories
 * (20 real apps each = 200 apps) using authoritative metadata from Homebrew's cask API.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import type { AppSpec, CategorySpec, PricingModel } from '../src/schema/types.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');

interface BrewCask {
  token: string;
  name?: string[];
  homepage?: string;
  desc?: string;
  artifacts?: Array<Record<string, unknown>>;
}

interface SeedApp {
  id: string;
  name?: string;
  developer: string;
  website?: string;
  brewCask?: string;
  localPaths?: string[];
  pricing: PricingModel;
  priceNote: string;
  openSource?: boolean;
  caps: string[];
}

interface SeedCategory {
  spec: CategorySpec;
  apps: SeedApp[];
}

const CATEGORIES: SeedCategory[] = [
  {
    spec: {
      id: 'screen-capture',
      name: 'Screen Capture',
      tagline: 'macOS screenshot, scrolling capture, OCR, and screen recording tools.',
      capabilities: [
        { id: 'region-screenshot', label: 'Region Capture', description: 'Area capture directly to clipboard.' },
        { id: 'inline-annotate', label: 'Annotation', description: 'Shapes, arrows, mosaic redaction, text.' },
        { id: 'scrolling-capture', label: 'Scrolling Capture', description: 'Stitch tall views into one long image.' },
        { id: 'offline-ocr', label: 'Offline OCR', description: 'Local text extraction without cloud upload.' },
        { id: 'desktop-pin', label: 'Desktop Pin', description: 'Always-on-top floating capture pin.' },
        { id: 'screen-recording', label: 'Video / GIF', description: 'Region recording to MP4 or GIF.' },
        { id: 'clip-trim', label: 'Clip Trim', description: 'Built-in trim before sharing.' },
      ],
      metrics: [
        { id: 'hotkey-to-overlay-ms', label: 'Hotkey Latency', unit: 'ms', direction: 'lower-is-better', description: 'Hotkey trigger to selection overlay first frame.' },
        { id: 'clip-10s-mp4-kb', label: '10s UI Clip Size', unit: 'KB', direction: 'lower-is-better', description: 'Encoded MP4 size for a 10s 1080p UI workflow.' },
      ],
    },
    apps: [
      { id: 'flick', name: 'Flick', developer: 'nightsumx', website: 'https://flick.flowsrun.com', localPaths: ['/Users/sum/Developer/flick/build/Flick.app', '/Applications/Flick.app'], pricing: 'one-time-buyout', priceNote: 'Free / Pro buyout', caps: ['region-screenshot', 'inline-annotate', 'scrolling-capture', 'offline-ocr', 'desktop-pin', 'screen-recording', 'clip-trim'] },
      { id: 'apple-screenshot', name: 'Apple Screenshot', developer: 'Apple', website: 'https://support.apple.com/guide/mac-help/take-a-screenshot-mh26782/mac', localPaths: ['/System/Applications/Utilities/Screenshot.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['region-screenshot', 'inline-annotate', 'screen-recording', 'clip-trim'] },
      { id: 'cleanshot-x', name: 'CleanShot X', developer: 'MakeTheWeb', brewCask: 'cleanshot', pricing: 'one-time-buyout', priceNote: '$29 (1yr updates)', caps: ['region-screenshot', 'inline-annotate', 'scrolling-capture', 'offline-ocr', 'desktop-pin', 'screen-recording', 'clip-trim'] },
      { id: 'shottr', name: 'Shottr', developer: 'Max Kovalenko', brewCask: 'shottr', pricing: 'one-time-buyout', priceNote: 'Free / $12', caps: ['region-screenshot', 'inline-annotate', 'scrolling-capture', 'offline-ocr', 'desktop-pin'] },
      { id: 'snipaste', name: 'Snipaste', developer: 'Liule', brewCask: 'snipaste', pricing: 'freemium', priceNote: 'Free / Pro buyout', caps: ['region-screenshot', 'inline-annotate', 'desktop-pin'] },
      { id: 'pixpin', name: 'PixPin', developer: 'PixPin', brewCask: 'pixpin', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['region-screenshot', 'inline-annotate', 'scrolling-capture', 'offline-ocr', 'desktop-pin', 'screen-recording'] },
      { id: 'kap', name: 'Kap', developer: 'Wulkano', brewCask: 'kap', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['screen-recording', 'clip-trim'] },
      { id: 'screen-studio', name: 'Screen Studio', developer: 'Adam Pietrasiak', brewCask: 'screen-studio', pricing: 'subscription', priceNote: '$9/mo or $229', caps: ['screen-recording', 'clip-trim'] },
      { id: 'screenflare', name: 'Screenflare', developer: 'Screenflare', website: 'https://screenflare.app', localPaths: ['/Applications/Screenflare.app'], pricing: 'one-time-buyout', priceNote: 'One-time license', caps: ['screen-recording', 'clip-trim'] },
      { id: 'obs', name: 'OBS Studio', developer: 'OBS Project', brewCask: 'obs', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['screen-recording'] },
      { id: 'flameshot', name: 'Flameshot', developer: 'Flameshot', brewCask: 'flameshot', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['region-screenshot', 'inline-annotate', 'desktop-pin'] },
      { id: 'xnapper', name: 'Xnapper', developer: 'Tony Dinh', brewCask: 'xnapper', pricing: 'one-time-buyout', priceNote: 'Free / $30', caps: ['region-screenshot', 'inline-annotate'] },
      { id: 'loom', name: 'Loom', developer: 'Atlassian', brewCask: 'loom', pricing: 'freemium', priceNote: 'Free / $15/mo', caps: ['region-screenshot', 'screen-recording', 'clip-trim'] },
      { id: 'screenflick', name: 'Screenflick', developer: 'Araelium', brewCask: 'screenflick', pricing: 'one-time-buyout', priceNote: '$35 buyout', caps: ['screen-recording', 'clip-trim'] },
      { id: 'licecap', name: 'LICEcap', developer: 'Cockos', brewCask: 'licecap', pricing: 'free-oss', priceNote: 'Free (GPL)', openSource: true, caps: ['screen-recording'] },
      { id: 'gifox', name: 'Gifox', developer: 'Gifox', brewCask: 'gifox', pricing: 'one-time-buyout', priceNote: 'Free / $15', caps: ['screen-recording', 'clip-trim'] },
      { id: 'cap', name: 'Cap', developer: 'Cap Software', brewCask: 'cap', pricing: 'freemium', priceNote: 'OSS / Pro', openSource: true, caps: ['screen-recording', 'clip-trim'] },
      { id: 'presentify', name: 'Presentify', developer: 'Ram Patra', brewCask: 'presentify', pricing: 'one-time-buyout', priceNote: '$7 buyout', caps: ['inline-annotate'] },
      { id: 'dropshare', name: 'Dropshare', developer: 'Timo Josten', brewCask: 'dropshare', pricing: 'one-time-buyout', priceNote: '$25 buyout', caps: ['region-screenshot', 'inline-annotate', 'screen-recording'] },
      { id: 'snagit', name: 'Snagit', developer: 'TechSmith', brewCask: 'snagit', pricing: 'subscription', priceNote: '$39/yr', caps: ['region-screenshot', 'inline-annotate', 'scrolling-capture', 'offline-ocr', 'screen-recording', 'clip-trim'] },
    ],
  },
  {
    spec: {
      id: 'browsers',
      name: 'Browsers',
      tagline: 'Desktop web browsers evaluated on engine bloat, telemetry SDKs, and idle RAM tax.',
      capabilities: [
        { id: 'extensions', label: 'Extensions', description: 'WebExtension / Safari extension ecosystem.' },
        { id: 'adblock-builtin', label: 'Built-in Blocker', description: 'Native tracker/ad blocking out of the box.' },
        { id: 'vertical-tabs', label: 'Vertical Tabs', description: 'Native sidebar/vertical tab management.' },
        { id: 'profiles', label: 'Profiles', description: 'Isolated cookie/session profiles.' },
        { id: 'devtools', label: 'DevTools', description: 'Full web inspector & profiler.' },
      ],
      metrics: [
        { id: 'tabs-20-ram-mb', label: '20-Tab RAM', unit: 'MB', direction: 'lower-is-better', description: 'Total multi-process footprint with 20 standard tabs.' },
      ],
    },
    apps: [
      { id: 'safari', name: 'Safari', developer: 'Apple', website: 'https://www.apple.com/safari/', localPaths: ['/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app', '/Applications/Safari.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['extensions', 'profiles', 'devtools'] },
      { id: 'google-chrome', name: 'Google Chrome', developer: 'Google', brewCask: 'google-chrome', pricing: 'free-closed', priceNote: 'Free', caps: ['extensions', 'profiles', 'devtools'] },
      { id: 'arc', name: 'Arc', developer: 'The Browser Company', brewCask: 'arc', pricing: 'free-closed', priceNote: 'Free', caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'brave', name: 'Brave', developer: 'Brave Software', brewCask: 'brave-browser', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'adblock-builtin', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'firefox', name: 'Firefox', developer: 'Mozilla', brewCask: 'firefox', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'zen', name: 'Zen Browser', developer: 'Zen Team', brewCask: 'zen', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'orion', name: 'Orion', developer: 'Kagi', brewCask: 'orion', pricing: 'freemium', priceNote: 'Free / Kagi+', caps: ['extensions', 'adblock-builtin', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'vivaldi', name: 'Vivaldi', developer: 'Vivaldi', brewCask: 'vivaldi', pricing: 'free-closed', priceNote: 'Free', caps: ['extensions', 'adblock-builtin', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'microsoft-edge', name: 'Microsoft Edge', developer: 'Microsoft', brewCask: 'microsoft-edge', pricing: 'free-closed', priceNote: 'Free', caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'opera', name: 'Opera', developer: 'Opera', brewCask: 'opera', pricing: 'free-closed', priceNote: 'Free', caps: ['extensions', 'adblock-builtin', 'profiles', 'devtools'] },
      { id: 'chromium', name: 'Chromium', developer: 'Chromium', brewCask: 'chromium', pricing: 'free-oss', priceNote: 'Free (BSD)', openSource: true, caps: ['extensions', 'profiles', 'devtools'] },
      { id: 'tor-browser', name: 'Tor Browser', developer: 'Tor Project', brewCask: 'tor-browser', pricing: 'free-oss', priceNote: 'Free (OSS)', openSource: true, caps: ['adblock-builtin', 'devtools'] },
      { id: 'mullvad-browser', name: 'Mullvad Browser', developer: 'Mullvad', brewCask: 'mullvad-browser', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'adblock-builtin', 'devtools'] },
      { id: 'floorp', name: 'Floorp', developer: 'Ablaze', brewCask: 'floorp', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'librewolf', name: 'LibreWolf', developer: 'LibreWolf', brewCask: 'librewolf', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'adblock-builtin', 'profiles', 'devtools'] },
      { id: 'min', name: 'Min', developer: 'Min Browser', brewCask: 'min', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['adblock-builtin', 'devtools'] },
      { id: 'duckduckgo', name: 'DuckDuckGo', developer: 'DuckDuckGo', brewCask: 'duckduckgo', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['adblock-builtin'] },
      { id: 'sigmaos', name: 'SigmaOS', developer: 'SigmaOS', brewCask: 'sigmaos', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['extensions', 'adblock-builtin', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'waterfox', name: 'Waterfox', developer: 'Waterfox', brewCask: 'waterfox', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['extensions', 'vertical-tabs', 'profiles', 'devtools'] },
      { id: 'helium-browser', name: 'Helium', developer: 'imput', brewCask: 'helium-browser', pricing: 'free-oss', priceNote: 'Free (GPL)', openSource: true, caps: ['extensions', 'adblock-builtin', 'profiles', 'devtools'] },
    ],
  },
  {
    spec: {
      id: 'terminals',
      name: 'Terminals',
      tagline: 'macOS terminal emulators compared on GPU rendering, binary weight, and idle footprint.',
      capabilities: [
        { id: 'gpu-accel', label: 'GPU Rendered', description: 'Metal / OpenGL accelerated glyph rendering.' },
        { id: 'splits-tabs', label: 'Splits & Tabs', description: 'Native split panes and tabs without tmux.' },
        { id: 'ligatures', label: 'Ligatures', description: 'Programming font ligatures & TrueColor.' },
        { id: 'image-proto', label: 'Inline Images', description: 'Kitty / Sixel / iTerm2 image protocol.' },
        { id: 'ssh-manager', label: 'SSH Manager', description: 'Built-in remote host vault / SFTP.' },
      ],
      metrics: [
        { id: 'scroll-100k-lines-ms', label: '100K Line Cat', unit: 'ms', direction: 'lower-is-better', description: 'Time to flush 100,000 lines of UTF-8 text.' },
      ],
    },
    apps: [
      { id: 'apple-terminal', name: 'Apple Terminal', developer: 'Apple', website: 'https://support.apple.com/guide/terminal/welcome/mac', localPaths: ['/System/Applications/Utilities/Terminal.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['splits-tabs'] },
      { id: 'ghostty', name: 'Ghostty', developer: 'Mitchell Hashimoto', brewCask: 'ghostty', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures', 'image-proto'] },
      { id: 'iterm2', name: 'iTerm2', developer: 'George Nachman', brewCask: 'iterm2', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures', 'image-proto'] },
      { id: 'warp', name: 'Warp', developer: 'Warp', brewCask: 'warp', pricing: 'freemium', priceNote: 'Free / Team', caps: ['gpu-accel', 'splits-tabs', 'ligatures'] },
      { id: 'kitty', name: 'Kitty', developer: 'Kovid Goyal', brewCask: 'kitty', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures', 'image-proto'] },
      { id: 'alacritty', name: 'Alacritty', developer: 'Alacritty', brewCask: 'alacritty', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['gpu-accel'] },
      { id: 'wezterm', name: 'WezTerm', developer: 'Wez Furlong', brewCask: 'wezterm', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures', 'image-proto', 'ssh-manager'] },
      { id: 'rio', name: 'Rio', developer: 'Raphael Amorim', brewCask: 'rio', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures', 'image-proto'] },
      { id: 'hyper', name: 'Hyper', developer: 'Vercel', brewCask: 'hyper', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['splits-tabs', 'ligatures'] },
      { id: 'tabby', name: 'Tabby', developer: 'Eugeny', brewCask: 'tabby', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['splits-tabs', 'ligatures', 'ssh-manager'] },
      { id: 'wave', name: 'Wave Terminal', developer: 'Command Line Inc', brewCask: 'wave', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['splits-tabs', 'ligatures', 'ssh-manager'] },
      { id: 'cmux', name: 'cmux', developer: 'manaflow', brewCask: 'cmux', pricing: 'free-oss', priceNote: 'Free (OSS)', openSource: true, caps: ['gpu-accel', 'splits-tabs', 'ligatures'] },
      { id: 'contour', name: 'Contour', developer: 'Christian Parpart', brewCask: 'contour', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['gpu-accel', 'ligatures', 'image-proto'] },
      { id: 'cool-retro-term', name: 'Cool Retro Term', developer: 'Swordfish90', brewCask: 'cool-retro-term', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['gpu-accel'] },
      { id: 'electerm', name: 'Electerm', developer: 'ZHAO Xudong', brewCask: 'electerm', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['splits-tabs', 'ssh-manager'] },
      { id: 'termius', name: 'Termius', developer: 'Termius', brewCask: 'termius', pricing: 'freemium', priceNote: 'Free / $10/mo', caps: ['splits-tabs', 'ssh-manager'] },
      { id: 'royal-tsx', name: 'Royal TSX', developer: 'Royal Apps', brewCask: 'royal-tsx', pricing: 'one-time-buyout', priceNote: 'Free / €49', caps: ['splits-tabs', 'ssh-manager'] },
      { id: 'windterm', name: 'WindTerm', developer: 'KingToolbox', brewCask: 'windterm', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['splits-tabs', 'ssh-manager'] },
      { id: 'extraterm', name: 'Extraterm', developer: 'Simon Edwards', brewCask: 'extraterm', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['splits-tabs', 'ligatures', 'image-proto'] },
      { id: 'termora', name: 'Termora', developer: 'TermoraDev', brewCask: 'termora', pricing: 'free-oss', priceNote: 'Free (OSS)', openSource: true, caps: ['splits-tabs', 'ssh-manager'] },
    ],
  },
  {
    spec: {
      id: 'editors',
      name: 'Code Editors',
      tagline: 'Native vs Electron vs JVM code editors and IDEs measured on real disk weight and RAM.',
      capabilities: [
        { id: 'lsp', label: 'LSP / IntelliSense', description: 'Language Server diagnostics and completions.' },
        { id: 'multi-cursor', label: 'Multi-Cursor', description: 'Multiple simultaneous selections.' },
        { id: 'git-builtin', label: 'Built-in Git', description: 'Diff gutter, staging, commit UI.' },
        { id: 'terminal-builtin', label: 'Integrated Terminal', description: 'Built-in shell panel.' },
        { id: 'extensions', label: 'Plugin Ecosystem', description: 'Third-party extensions or plugins.' },
      ],
      metrics: [
        { id: 'open-100mb-file-ms', label: 'Open 100MB File', unit: 'ms', direction: 'lower-is-better', description: 'Time to open and render a 100MB minified file.' },
      ],
    },
    apps: [
      { id: 'zed', name: 'Zed', developer: 'Zed Industries', brewCask: 'zed', pricing: 'free-oss', priceNote: 'Free (GPL/Apache)', openSource: true, caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'vscode', name: 'VS Code', developer: 'Microsoft', brewCask: 'visual-studio-code', pricing: 'free-closed', priceNote: 'Free', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'cursor', name: 'Cursor', developer: 'Anysphere', website: 'https://cursor.com', localPaths: ['/Applications/Cursor.app'], pricing: 'freemium', priceNote: 'Free / $20/mo', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'sublime-text', name: 'Sublime Text', developer: 'Sublime HQ', brewCask: 'sublime-text', pricing: 'one-time-buyout', priceNote: '$99 (3yr updates)', caps: ['lsp', 'multi-cursor', 'git-builtin', 'extensions'] },
      { id: 'nova', name: 'Nova', developer: 'Panic', brewCask: 'nova', pricing: 'one-time-buyout', priceNote: '$99 (1yr updates)', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'bbedit', name: 'BBEdit', developer: 'Bare Bones', brewCask: 'bbedit', pricing: 'freemium', priceNote: 'Free / $60', caps: ['lsp', 'multi-cursor', 'git-builtin'] },
      { id: 'coteditor', name: 'CotEditor', developer: '1024jp', brewCask: 'coteditor', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['multi-cursor'] },
      { id: 'lapce', name: 'Lapce', developer: 'Lapce', brewCask: 'lapce', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'codeedit', name: 'CodeEdit', developer: 'CodeEdit', brewCask: 'codeedit', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['lsp', 'git-builtin', 'terminal-builtin'] },
      { id: 'textmate', name: 'TextMate', developer: 'MacroMates', brewCask: 'textmate', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['multi-cursor', 'git-builtin', 'extensions'] },
      { id: 'vscodium', name: 'VSCodium', developer: 'VSCodium', brewCask: 'vscodium', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'pulsar', name: 'Pulsar', developer: 'Pulsar Edit', brewCask: 'pulsar', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['multi-cursor', 'git-builtin', 'extensions'] },
      { id: 'neovide', name: 'Neovide', developer: 'Neovide', brewCask: 'neovide-app', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['lsp', 'terminal-builtin', 'extensions'] },
      { id: 'emacs', name: 'GNU Emacs', developer: 'GNU', brewCask: 'emacs-app', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['lsp', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'geany', name: 'Geany', developer: 'Geany', brewCask: 'geany', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['terminal-builtin', 'extensions'] },
      { id: 'webstorm', name: 'WebStorm', developer: 'JetBrains', brewCask: 'webstorm', pricing: 'freemium', priceNote: 'Free non-comm / Sub', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'intellij-ce', name: 'IntelliJ IDEA CE', developer: 'JetBrains', brewCask: 'intellij-idea-ce', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'pycharm-ce', name: 'PyCharm CE', developer: 'JetBrains', brewCask: 'pycharm-ce', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'trae', name: 'Trae', developer: 'ByteDance', brewCask: 'trae', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
      { id: 'kiro', name: 'Kiro', developer: 'AWS', brewCask: 'kiro', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['lsp', 'multi-cursor', 'git-builtin', 'terminal-builtin', 'extensions'] },
    ],
  },
  {
    spec: {
      id: 'notes',
      name: 'Notes & Markdown',
      tagline: 'Knowledge bases and Markdown editors audited for local-first ownership and bloat.',
      capabilities: [
        { id: 'local-files', label: 'Plain Local Files', description: 'Stores notes as readable local Markdown files.' },
        { id: 'offline-full', label: '100% Offline', description: 'Works fully without account or cloud.' },
        { id: 'backlinks', label: 'Bi-directional Links', description: 'Wiki-links and graph references.' },
        { id: 'wysiwyg-md', label: 'Live Preview', description: 'Inline live Markdown rendering.' },
        { id: 'export-pdf', label: 'PDF / HTML Export', description: 'Built-in document export.' },
      ],
      metrics: [
        { id: 'search-10k-notes-ms', label: '10K Notes Search', unit: 'ms', direction: 'lower-is-better', description: 'Full-text query latency across 10,000 Markdown files.' },
      ],
    },
    apps: [
      { id: 'apple-notes', name: 'Apple Notes', developer: 'Apple', website: 'https://www.icloud.com/notes', localPaths: ['/System/Applications/Notes.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'obsidian', name: 'Obsidian', developer: 'Obsidian', brewCask: 'obsidian', pricing: 'freemium', priceNote: 'Free / Sync $4/mo', caps: ['local-files', 'offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'notion', name: 'Notion', developer: 'Notion Labs', brewCask: 'notion', pricing: 'freemium', priceNote: 'Free / $10/mo', caps: ['backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'typora', name: 'Typora', developer: 'Abner Lee', brewCask: 'typora', pricing: 'one-time-buyout', priceNote: '$14.99 buyout', caps: ['local-files', 'offline-full', 'wysiwyg-md', 'export-pdf'] },
      { id: 'logseq', name: 'Logseq', developer: 'Logseq', brewCask: 'logseq', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['local-files', 'offline-full', 'backlinks', 'wysiwyg-md'] },
      { id: 'craft', name: 'Craft', developer: 'Craft Docs', brewCask: 'craft', pricing: 'freemium', priceNote: 'Free / $8/mo', caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'siyuan', name: 'SiYuan', developer: 'b3log', brewCask: 'siyuan', pricing: 'freemium', priceNote: 'OSS / Sync buyout', openSource: true, caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'joplin', name: 'Joplin', developer: 'Laurent Cozic', brewCask: 'joplin', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['offline-full', 'wysiwyg-md', 'export-pdf'] },
      { id: 'appflowy', name: 'AppFlowy', developer: 'AppFlowy', brewCask: 'appflowy', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['offline-full', 'wysiwyg-md', 'export-pdf'] },
      { id: 'anytype', name: 'Anytype', developer: 'Any Association', brewCask: 'anytype', pricing: 'freemium', priceNote: 'Free / Cloud', openSource: true, caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'fsnotes', name: 'FSNotes', developer: 'Oleksandr Hlushchenko', brewCask: 'fsnotes', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['local-files', 'offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'markedit', name: 'MarkEdit', developer: 'Cyan', brewCask: 'markedit', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['local-files', 'offline-full'] },
      { id: 'macdown', name: 'MacDown', developer: 'MacDown', brewCask: 'macdown', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['local-files', 'offline-full', 'wysiwyg-md', 'export-pdf'] },
      { id: 'standard-notes', name: 'Standard Notes', developer: 'Proton', brewCask: 'standard-notes', pricing: 'freemium', priceNote: 'Free / $90/yr', openSource: true, caps: ['offline-full', 'wysiwyg-md', 'export-pdf'] },
      { id: 'zettlr', name: 'Zettlr', developer: 'Hendrik Erz', brewCask: 'zettlr', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['local-files', 'offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'simplenote', name: 'Simplenote', developer: 'Automattic', brewCask: 'simplenote', pricing: 'free-oss', priceNote: 'Free (GPL)', openSource: true, caps: ['offline-full'] },
      { id: 'affine', name: 'AFFiNE', developer: 'ToEverything', brewCask: 'affine', pricing: 'freemium', priceNote: 'OSS / Pro', openSource: true, caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'capacities', name: 'Capacities', developer: 'Capacities', brewCask: 'capacities', pricing: 'freemium', priceNote: 'Free / $10/mo', caps: ['backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'heptabase', name: 'Heptabase', developer: 'Heptabase', brewCask: 'heptabase', pricing: 'subscription', priceNote: '$12/mo', caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
      { id: 'remnote', name: 'RemNote', developer: 'RemNote', brewCask: 'remnote', pricing: 'freemium', priceNote: 'Free / $8/mo', caps: ['offline-full', 'backlinks', 'wysiwyg-md', 'export-pdf'] },
    ],
  },
  {
    spec: {
      id: 'launchers-clipboard',
      name: 'Launchers & Clipboard',
      tagline: 'Always-resident macOS launchers, clipboard managers, and shortcut helpers.',
      capabilities: [
        { id: 'app-launcher', label: 'App Launcher', description: 'Instant fuzzy app and file search.' },
        { id: 'clipboard-history', label: 'Clipboard History', description: 'Persistent searchable copy history.' },
        { id: 'snippets', label: 'Text Snippets', description: 'Expandable text templates.' },
        { id: 'offline-local', label: 'Local-Only', description: 'Zero required account or cloud sync.' },
        { id: 'extensions', label: 'Scripts / Plugins', description: 'Custom workflow or script actions.' },
      ],
      metrics: [
        { id: 'hotkey-popup-ms', label: 'Popup Latency', unit: 'ms', direction: 'lower-is-better', description: 'Hotkey press to interactive command bar.' },
      ],
    },
    apps: [
      { id: 'raycast', name: 'Raycast', developer: 'Raycast', brewCask: 'raycast', pricing: 'freemium', priceNote: 'Free / $8/mo', caps: ['app-launcher', 'clipboard-history', 'snippets', 'offline-local', 'extensions'] },
      { id: 'alfred', name: 'Alfred', developer: 'Running with Crayons', brewCask: 'alfred', pricing: 'one-time-buyout', priceNote: 'Free / £34', caps: ['app-launcher', 'clipboard-history', 'snippets', 'offline-local', 'extensions'] },
      { id: 'maccy', name: 'Maccy', developer: 'Alex Rodionov', brewCask: 'maccy', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['clipboard-history', 'offline-local'] },
      { id: 'copyclip', name: 'CopyClip', developer: 'FIPLAB', brewCask: 'copyclip', pricing: 'freemium', priceNote: 'Free / Plus', caps: ['clipboard-history', 'offline-local'] },
      { id: 'paste', name: 'Paste', developer: 'Paste Team', brewCask: 'paste', pricing: 'subscription', priceNote: '$30/yr', caps: ['clipboard-history'] },
      { id: 'flycut', name: 'Flycut', developer: 'Flycut', brewCask: 'flycut', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['clipboard-history', 'offline-local'] },
      { id: 'clipy', name: 'Clipy', developer: 'Econal', brewCask: 'clipy', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['clipboard-history', 'snippets', 'offline-local'] },
      { id: 'clipbook', name: 'ClipBook', developer: 'Ikhtiyor', brewCask: 'clipbook', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['clipboard-history', 'offline-local'] },
      { id: 'launchbar', name: 'LaunchBar', developer: 'Objective Development', brewCask: 'launchbar', pricing: 'one-time-buyout', priceNote: '$35 buyout', caps: ['app-launcher', 'clipboard-history', 'snippets', 'offline-local', 'extensions'] },
      { id: 'quicksilver', name: 'Quicksilver', developer: 'Quicksilver', brewCask: 'quicksilver', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['app-launcher', 'clipboard-history', 'offline-local', 'extensions'] },
      { id: 'monarch', name: 'Monarch', developer: 'Monarch', brewCask: 'monarch', pricing: 'one-time-buyout', priceNote: '$20 buyout', caps: ['app-launcher', 'clipboard-history', 'offline-local'] },
      { id: 'sol', name: 'Sol', developer: 'Oscar Franco', brewCask: 'sol', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['app-launcher', 'clipboard-history', 'offline-local'] },
      { id: 'leader-key', name: 'Leader Key', developer: 'Mikkel Malmberg', brewCask: 'leader-key', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['app-launcher', 'offline-local'] },
      { id: 'yoink', name: 'Yoink', developer: 'Eternal Storms', brewCask: 'yoink', pricing: 'one-time-buyout', priceNote: '$9 buyout', caps: ['clipboard-history', 'offline-local'] },
      { id: 'popclip', name: 'PopClip', developer: 'Pilotmoon', brewCask: 'popclip', pricing: 'one-time-buyout', priceNote: '$24 buyout', caps: ['offline-local', 'extensions'] },
      { id: 'cleanclip', name: 'CleanClip', developer: 'CleanClip', brewCask: 'cleanclip', pricing: 'one-time-buyout', priceNote: 'Free / Buyout', caps: ['clipboard-history', 'offline-local'] },
      { id: 'pastenow', name: 'PasteNow', developer: 'Geng', brewCask: 'pastenow', pricing: 'one-time-buyout', priceNote: '$8 buyout', caps: ['clipboard-history', 'offline-local'] },
      { id: 'unclutter', name: 'Unclutter', developer: 'Eugene Krupnov', brewCask: 'unclutter', pricing: 'one-time-buyout', priceNote: '$20 buyout', caps: ['clipboard-history', 'offline-local'] },
      { id: 'espanso', name: 'Espanso', developer: 'Federico Terzi', brewCask: 'espanso', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['snippets', 'offline-local', 'extensions'] },
      { id: 'hammerspoon', name: 'Hammerspoon', developer: 'Hammerspoon', brewCask: 'hammerspoon', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['app-launcher', 'clipboard-history', 'offline-local', 'extensions'] },
    ],
  },
  {
    spec: {
      id: 'window-managers',
      name: 'Window & System Utils',
      tagline: 'Background macOS window managers, menu bar utilities, and system monitors.',
      capabilities: [
        { id: 'window-snap', label: 'Window Tiling/Snap', description: 'Keyboard or drag window positioning.' },
        { id: 'menubar-util', label: 'Menu Bar / Display', description: 'Menu bar hiding, monitor, or battery control.' },
        { id: 'daemon-light', label: 'Agent Daemon', description: 'Runs quietly without Dock clutter.' },
        { id: 'offline-local', label: '100% Offline', description: 'No account or cloud backend required.' },
      ],
      metrics: [
        { id: 'idle-ram-mb', label: 'Daemon Idle RAM', unit: 'MB', direction: 'lower-is-better', description: 'Resident background memory tax.' },
      ],
    },
    apps: [
      { id: 'rectangle', name: 'Rectangle', developer: 'Ryan Hanson', brewCask: 'rectangle', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'amethyst', name: 'Amethyst', developer: 'Ian Ynda-Hummel', brewCask: 'amethyst', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'magnet', name: 'Magnet', developer: 'CrowdCafe', website: 'https://magnet.crowdcafe.com', localPaths: ['/Applications/Magnet.app'], pricing: 'one-time-buyout', priceNote: '$5 buyout', caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'moom', name: 'Moom', developer: 'Many Tricks', brewCask: 'moom', pricing: 'one-time-buyout', priceNote: '$15 buyout', caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'loop', name: 'Loop', developer: 'MrKai77', brewCask: 'loop', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'swish', name: 'Swish', developer: 'Highly Opinionated', brewCask: 'swish', pricing: 'one-time-buyout', priceNote: '$16 buyout', caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'alt-tab', name: 'AltTab', developer: 'Louis Pontoise', brewCask: 'alt-tab', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'ice', name: 'Ice', developer: 'Jordan Baird', brewCask: 'jordanbaird-ice', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'bartender', name: 'Bartender', developer: 'Applause Group', brewCask: 'bartender', pricing: 'one-time-buyout', priceNote: '$20 buyout', caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'hiddenbar', name: 'Hidden Bar', developer: 'Dwarves Foundation', brewCask: 'hiddenbar', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'stats', name: 'Stats', developer: 'Serhiy Mytrovtsiy', brewCask: 'stats', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'monitorcontrol', name: 'MonitorControl', developer: 'MonitorControl', brewCask: 'monitorcontrol', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'betterdisplay', name: 'BetterDisplay', developer: 'waydabber', brewCask: 'betterdisplay', pricing: 'freemium', priceNote: 'Free / $20', caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'lunar', name: 'Lunar', developer: 'Alin Panaitiu', brewCask: 'lunar', pricing: 'freemium', priceNote: 'Free / $23', caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'bettertouchtool', name: 'BetterTouchTool', developer: 'folivora.ai', brewCask: 'bettertouchtool', pricing: 'one-time-buyout', priceNote: '$12 / $24 lifetime', caps: ['window-snap', 'menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'aldente', name: 'AlDente', developer: 'AppHouseKitchen', brewCask: 'aldente', pricing: 'freemium', priceNote: 'Free / $27', caps: ['menubar-util', 'daemon-light', 'offline-local'] },
      { id: 'appcleaner', name: 'AppCleaner', developer: 'FreeMacSoft', brewCask: 'appcleaner', pricing: 'free-closed', priceNote: 'Free', caps: ['offline-local'] },
      { id: 'pearcleaner', name: 'Pearcleaner', developer: 'Alienator88', brewCask: 'pearcleaner', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['offline-local'] },
      { id: 'tiles', name: 'Tiles', developer: 'SemPliFica', brewCask: 'tiles', pricing: 'free-closed', priceNote: 'Free', caps: ['window-snap', 'daemon-light', 'offline-local'] },
      { id: 'divvy', name: 'Divvy', developer: 'Mizage', brewCask: 'divvy', pricing: 'one-time-buyout', priceNote: '$14 buyout', caps: ['window-snap', 'daemon-light', 'offline-local'] },
    ],
  },
  {
    spec: {
      id: 'api-git-db',
      name: 'API, Git & DB Tools',
      tagline: 'Developer clients for HTTP/API testing, Git GUIs, database browsers, and containers.',
      capabilities: [
        { id: 'http-client', label: 'HTTP / Proxy', description: 'REST/GraphQL requests or HTTP traffic inspection.' },
        { id: 'git-gui', label: 'Git GUI', description: 'Visual commit graph, hunk staging, merge.' },
        { id: 'db-client', label: 'DB Browser', description: 'SQL/NoSQL query & table editor.' },
        { id: 'offline-local', label: 'Local-Only', description: 'No mandatory cloud login to use.' },
      ],
      metrics: [
        { id: 'cold-start-ms', label: 'Cold Start', unit: 'ms', direction: 'lower-is-better', description: 'App launch to ready process.' },
      ],
    },
    apps: [
      { id: 'bruno', name: 'Bruno', developer: 'Bruno', brewCask: 'bruno', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['http-client', 'offline-local'] },
      { id: 'postman', name: 'Postman', developer: 'Postman', brewCask: 'postman', pricing: 'freemium', priceNote: 'Free / $14/mo', caps: ['http-client'] },
      { id: 'insomnia', name: 'Insomnia', developer: 'Kong', brewCask: 'insomnia', pricing: 'freemium', priceNote: 'Free / Pro', openSource: true, caps: ['http-client', 'offline-local'] },
      { id: 'yaak', name: 'Yaak', developer: 'Gregory Schier', brewCask: 'yaak', pricing: 'freemium', priceNote: 'Free personal / $50/yr', openSource: true, caps: ['http-client', 'offline-local'] },
      { id: 'proxyman', name: 'Proxyman', developer: 'Proxyman', brewCask: 'proxyman', pricing: 'freemium', priceNote: 'Free / $69', caps: ['http-client', 'offline-local'] },
      { id: 'reqable', name: 'Reqable', developer: 'Reqable', brewCask: 'reqable', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['http-client', 'offline-local'] },
      { id: 'hoppscotch', name: 'Hoppscotch', developer: 'Hoppscotch', brewCask: 'hoppscotch', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['http-client', 'offline-local'] },
      { id: 'charles', name: 'Charles Proxy', developer: 'XK72', brewCask: 'charles', pricing: 'one-time-buyout', priceNote: '$50 buyout', caps: ['http-client', 'offline-local'] },
      { id: 'tableplus', name: 'TablePlus', developer: 'TablePlus', brewCask: 'tableplus', pricing: 'one-time-buyout', priceNote: 'Free / $99', caps: ['db-client', 'offline-local'] },
      { id: 'sequel-ace', name: 'Sequel Ace', developer: 'Sequel Ace', brewCask: 'sequel-ace', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['db-client', 'offline-local'] },
      { id: 'dbeaver', name: 'DBeaver CE', developer: 'DBeaver', brewCask: 'dbeaver-community', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['db-client', 'offline-local'] },
      { id: 'datagrip', name: 'DataGrip', developer: 'JetBrains', brewCask: 'datagrip', pricing: 'subscription', priceNote: '$99/yr', caps: ['db-client', 'offline-local'] },
      { id: 'beekeeper-studio', name: 'Beekeeper Studio', developer: 'Beekeeper', brewCask: 'beekeeper-studio', pricing: 'freemium', priceNote: 'OSS / Pro', openSource: true, caps: ['db-client', 'offline-local'] },
      { id: 'fork', name: 'Fork', developer: 'Dan Pristupov', brewCask: 'fork', pricing: 'one-time-buyout', priceNote: '$59.99 buyout', caps: ['git-gui', 'offline-local'] },
      { id: 'tower', name: 'Tower', developer: 'fournova', brewCask: 'tower', pricing: 'subscription', priceNote: '$69/yr', caps: ['git-gui', 'offline-local'] },
      { id: 'sourcetree', name: 'Sourcetree', developer: 'Atlassian', brewCask: 'sourcetree', pricing: 'free-closed', priceNote: 'Free', caps: ['git-gui', 'offline-local'] },
      { id: 'github-desktop', name: 'GitHub Desktop', developer: 'GitHub', brewCask: 'github', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['git-gui', 'offline-local'] },
      { id: 'gitkraken', name: 'GitKraken', developer: 'GitKraken', brewCask: 'gitkraken', pricing: 'freemium', priceNote: 'Free / $5/mo', caps: ['git-gui'] },
      { id: 'sublime-merge', name: 'Sublime Merge', developer: 'Sublime HQ', brewCask: 'sublime-merge', pricing: 'one-time-buyout', priceNote: '$99 (3yr updates)', caps: ['git-gui', 'offline-local'] },
      { id: 'orbstack', name: 'OrbStack', developer: 'OrbStack', brewCask: 'orbstack', pricing: 'freemium', priceNote: 'Free personal / $8/mo', caps: ['offline-local'] },
    ],
  },
  {
    spec: {
      id: 'media-players',
      name: 'Media Players & Editors',
      tagline: 'Video/audio players and lightweight media utilities weighed for native efficiency.',
      capabilities: [
        { id: 'video-play', label: 'Video Playback', description: 'Hardware-accelerated local video playback.' },
        { id: 'audio-play', label: 'Audio / Music', description: 'Music library or streaming playback.' },
        { id: 'transcode-cut', label: 'Trim / Convert', description: 'Lossless cut, transcode, or audio edit.' },
        { id: 'offline-local', label: '100% Offline', description: 'Works without account or streaming cloud.' },
      ],
      metrics: [
        { id: 'playback-ram-mb', label: 'Playback RAM', unit: 'MB', direction: 'lower-is-better', description: 'Memory during 1080p playback.' },
      ],
    },
    apps: [
      { id: 'quicktime', name: 'QuickTime Player', developer: 'Apple', website: 'https://support.apple.com/guide/quicktime-player/welcome/mac', localPaths: ['/System/Applications/QuickTime Player.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['video-play', 'audio-play', 'transcode-cut', 'offline-local'] },
      { id: 'iina', name: 'IINA', developer: 'Collider LI', brewCask: 'iina', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['video-play', 'audio-play', 'offline-local'] },
      { id: 'vlc', name: 'VLC', developer: 'VideoLAN', brewCask: 'vlc', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['video-play', 'audio-play', 'transcode-cut', 'offline-local'] },
      { id: 'elmedia-player', name: 'Elmedia Player', developer: 'Electronic Team', brewCask: 'elmedia-player', pricing: 'freemium', priceNote: 'Free / $20', caps: ['video-play', 'audio-play', 'offline-local'] },
      { id: 'movist-pro', name: 'Movist Pro', developer: 'Movist', brewCask: 'movist-pro', pricing: 'one-time-buyout', priceNote: '$8 buyout', caps: ['video-play', 'offline-local'] },
      { id: 'losslesscut', name: 'LosslessCut', developer: 'Mikael Finstad', brewCask: 'losslesscut', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['video-play', 'transcode-cut', 'offline-local'] },
      { id: 'permute', name: 'Permute', developer: 'Charlie Monroe', brewCask: 'permute', pricing: 'one-time-buyout', priceNote: '$15 buyout', caps: ['transcode-cut', 'offline-local'] },
      { id: 'downie', name: 'Downie', developer: 'Charlie Monroe', brewCask: 'downie', pricing: 'one-time-buyout', priceNote: '$20 buyout', caps: ['transcode-cut'] },
      { id: 'neteasemusic', name: 'NetEase Music', developer: 'NetEase', brewCask: 'neteasemusic', pricing: 'freemium', priceNote: 'Free / VIP', caps: ['audio-play'] },
      { id: 'spotify', name: 'Spotify', developer: 'Spotify', brewCask: 'spotify', pricing: 'freemium', priceNote: 'Free / $12/mo', caps: ['audio-play'] },
      { id: 'yesplaymusic', name: 'YesPlayMusic', developer: 'qier222', brewCask: 'yesplaymusic', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['audio-play'] },
      { id: 'swinsian', name: 'Swinsian', developer: 'Swinsian', brewCask: 'swinsian', pricing: 'one-time-buyout', priceNote: '$25 buyout', caps: ['audio-play', 'offline-local'] },
      { id: 'audacity', name: 'Audacity', developer: 'Muse Group', brewCask: 'audacity', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['audio-play', 'transcode-cut', 'offline-local'] },
      { id: 'shotcut', name: 'Shotcut', developer: 'Meltytech', brewCask: 'shotcut', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['video-play', 'transcode-cut', 'offline-local'] },
      { id: 'kdenlive', name: 'Kdenlive', developer: 'KDE', brewCask: 'kdenlive', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['video-play', 'transcode-cut', 'offline-local'] },
      { id: 'foobar2000', name: 'foobar2000', developer: 'Peter Pawlowski', brewCask: 'foobar2000', pricing: 'free-closed', priceNote: 'Free', caps: ['audio-play', 'offline-local'] },
      { id: 'plex', name: 'Plex', developer: 'Plex', brewCask: 'plex', pricing: 'freemium', priceNote: 'Free / Plex Pass', caps: ['video-play', 'audio-play'] },
      { id: 'jellyfin', name: 'Jellyfin Media Player', developer: 'Jellyfin', brewCask: 'jellyfin-media-player', pricing: 'free-oss', priceNote: 'Free (GPL-2.0)', openSource: true, caps: ['video-play', 'audio-play', 'offline-local'] },
      { id: 'strawberry', name: 'Strawberry', developer: 'Jonas Kvinge', brewCask: 'strawberry', pricing: 'free-oss', priceNote: 'Free (GPL-3.0)', openSource: true, caps: ['audio-play', 'offline-local'] },
      { id: 'mp3tag', name: 'Mp3tag', developer: 'Florian Heidenreich', brewCask: 'mp3tag', pricing: 'one-time-buyout', priceNote: '$25 buyout', caps: ['offline-local'] },
    ],
  },
  {
    spec: {
      id: 'chat-mail',
      name: 'Chat & Mail',
      tagline: 'Daily messaging and email clients exposed for resident RAM tax and telemetry.',
      capabilities: [
        { id: 'im-chat', label: 'Instant Messaging', description: 'Real-time text, voice, or team chat.' },
        { id: 'email', label: 'Email Client', description: 'IMAP/Gmail/Exchange inbox client.' },
        { id: 'e2ee', label: 'E2E Encryption', description: 'End-to-end encrypted messaging or PGP.' },
        { id: 'native-notify', label: 'Multi-Account', description: 'Multiple workspaces or accounts.' },
      ],
      metrics: [
        { id: 'idle-ram-mb', label: 'Resident RAM', unit: 'MB', direction: 'lower-is-better', description: 'Memory consumed while sitting in background.' },
      ],
    },
    apps: [
      { id: 'apple-mail', name: 'Apple Mail', developer: 'Apple', website: 'https://support.apple.com/guide/mail/welcome/mac', localPaths: ['/System/Applications/Mail.app'], pricing: 'built-in', priceNote: 'Built-in macOS', caps: ['email', 'native-notify'] },
      { id: 'wechat', name: 'WeChat', developer: 'Tencent', brewCask: 'wechat', pricing: 'free-closed', priceNote: 'Free', caps: ['im-chat'] },
      { id: 'telegram', name: 'Telegram', developer: 'Telegram', brewCask: 'telegram', pricing: 'free-oss', priceNote: 'Free (GPL)', openSource: true, caps: ['im-chat', 'e2ee', 'native-notify'] },
      { id: 'discord', name: 'Discord', developer: 'Discord', brewCask: 'discord', pricing: 'freemium', priceNote: 'Free / Nitro', caps: ['im-chat', 'native-notify'] },
      { id: 'slack', name: 'Slack', developer: 'Salesforce', brewCask: 'slack', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['im-chat', 'native-notify'] },
      { id: 'whatsapp', name: 'WhatsApp', developer: 'Meta', brewCask: 'whatsapp', pricing: 'free-closed', priceNote: 'Free', caps: ['im-chat', 'e2ee'] },
      { id: 'signal', name: 'Signal', developer: 'Signal Foundation', brewCask: 'signal', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['im-chat', 'e2ee'] },
      { id: 'element', name: 'Element', developer: 'New Vector', brewCask: 'element', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['im-chat', 'e2ee', 'native-notify'] },
      { id: 'lark', name: 'Lark', developer: 'Lark Technologies', brewCask: 'lark', localPaths: ['/Applications/LarkSuite.app', '/Applications/Lark.app'], pricing: 'freemium', priceNote: 'Free / Pro', caps: ['im-chat', 'email', 'native-notify'] },
      { id: 'qq', name: 'QQ', developer: 'Tencent', brewCask: 'qq', pricing: 'free-closed', priceNote: 'Free', caps: ['im-chat', 'native-notify'] },
      { id: 'thunderbird', name: 'Thunderbird', developer: 'MZLA', brewCask: 'thunderbird', pricing: 'free-oss', priceNote: 'Free (MPL)', openSource: true, caps: ['email', 'e2ee', 'native-notify'] },
      { id: 'mimestream', name: 'Mimestream', developer: 'Mimestream', brewCask: 'mimestream', pricing: 'subscription', priceNote: '$50/yr', caps: ['email', 'native-notify'] },
      { id: 'mailmate', name: 'MailMate', developer: 'Freron', brewCask: 'mailmate', pricing: 'one-time-buyout', priceNote: '$50 buyout', caps: ['email', 'e2ee', 'native-notify'] },
      { id: 'beeper', name: 'Beeper', developer: 'Automattic', brewCask: 'beeper', pricing: 'freemium', priceNote: 'Free / Plus', caps: ['im-chat', 'e2ee', 'native-notify'] },
      { id: 'ferdium', name: 'Ferdium', developer: 'Ferdium', brewCask: 'ferdium', pricing: 'free-oss', priceNote: 'Free (Apache)', openSource: true, caps: ['im-chat', 'email', 'native-notify'] },
      { id: 'rambox', name: 'Rambox', developer: 'Rambox', brewCask: 'rambox', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['im-chat', 'email', 'native-notify'] },
      { id: 'mailspring', name: 'Mailspring', developer: 'Foundry 376', brewCask: 'mailspring', pricing: 'freemium', priceNote: 'Free / $8/mo', openSource: true, caps: ['email', 'native-notify'] },
      { id: 'postbox', name: 'Postbox', developer: 'eM Client', brewCask: 'postbox', pricing: 'one-time-buyout', priceNote: 'Legacy buyout', caps: ['email', 'native-notify'] },
      { id: 'superhuman', name: 'Superhuman', developer: 'Superhuman', brewCask: 'superhuman', pricing: 'subscription', priceNote: '$30/mo', caps: ['email', 'native-notify'] },
      { id: 'notion-calendar', name: 'Notion Calendar', developer: 'Notion', brewCask: 'notion-calendar', pricing: 'free-closed', priceNote: 'Free', caps: ['native-notify'] },
    ],
  },
  {
    spec: {
      id: 'ai-workbenches',
      name: 'AI Desktop Clients',
      tagline: 'Local AI chat, LLM runners, and multi-agent desktop workbenches.',
      capabilities: [
        { id: 'byok', label: 'BYOK / Custom API', description: 'Bring your own OpenAI/Anthropic/local endpoint.' },
        { id: 'local-llm', label: 'Local Models', description: 'Runs Ollama / GGUF / MLX locally.' },
        { id: 'mcp-tools', label: 'MCP / Agent Tools', description: 'Supports MCP servers or coding agents.' },
        { id: 'offline-local', label: 'Offline History', description: 'Local conversation storage without forced cloud.' },
      ],
      metrics: [
        { id: 'idle-ram-mb', label: 'Idle RAM', unit: 'MB', direction: 'lower-is-better', description: 'Background RAM with one open chat.' },
      ],
    },
    apps: [
      { id: 'filo', name: 'Filo', developer: 'nightsumx', website: 'https://filoapp.dev', localPaths: ['/Applications/Filo.app'], pricing: 'freemium', priceNote: 'Free / Pro', caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'claude', name: 'Claude', developer: 'Anthropic', brewCask: 'claude', pricing: 'freemium', priceNote: 'Free / $20/mo', caps: ['mcp-tools'] },
      { id: 'chatgpt', name: 'ChatGPT', developer: 'OpenAI', brewCask: 'chatgpt', pricing: 'freemium', priceNote: 'Free / $20/mo', caps: ['mcp-tools'] },
      { id: 'cherry-studio', name: 'Cherry Studio', developer: 'CherryHQ', brewCask: 'cherry-studio', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'chatbox', name: 'Chatbox', developer: 'Benn Huang', brewCask: 'chatbox', pricing: 'freemium', priceNote: 'OSS / Plus', openSource: true, caps: ['byok', 'local-llm', 'offline-local'] },
      { id: 'chatwise', name: 'ChatWise', developer: 'EGOIST', website: 'https://chatwise.app', localPaths: ['/Applications/ChatWise.app'], pricing: 'one-time-buyout', priceNote: 'Free / Pro buyout', caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'lm-studio', name: 'LM Studio', developer: 'Element Labs', brewCask: 'lm-studio', pricing: 'free-closed', priceNote: 'Free', caps: ['local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'jan', name: 'Jan', developer: 'Menlo Research', brewCask: 'jan', pricing: 'free-oss', priceNote: 'Free (AGPL)', openSource: true, caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'msty', name: 'Msty', developer: 'Msty', brewCask: 'msty', pricing: 'freemium', priceNote: 'Free / Pro', caps: ['byok', 'local-llm', 'offline-local'] },
      { id: 'anythingllm', name: 'AnythingLLM', developer: 'Mintplex Labs', brewCask: 'anythingllm', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'ollama-app', name: 'Ollama', developer: 'Ollama', brewCask: 'ollama-app', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['local-llm', 'offline-local'] },
      { id: 'gpt4all', name: 'GPT4All', developer: 'Nomic AI', brewCask: 'gpt4all', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['local-llm', 'offline-local'] },
      { id: 'diffusionbee', name: 'DiffusionBee', developer: 'Divam Gupta', brewCask: 'diffusionbee', pricing: 'free-oss', priceNote: 'Free (GPL)', openSource: true, caps: ['local-llm', 'offline-local'] },
      { id: 'draw-things', name: 'Draw Things', developer: 'Liu Liu', website: 'https://drawthings.ai', brewCask: 'draw-things', pricing: 'free-closed', priceNote: 'Free', caps: ['local-llm', 'offline-local'] },
      { id: 'macwhisper', name: 'MacWhisper', developer: 'Jordi Bruin', brewCask: 'macwhisper', pricing: 'freemium', priceNote: 'Free / €49', caps: ['local-llm', 'offline-local'] },
      { id: 'superwhisper', name: 'Superwhisper', developer: 'Neil S.', brewCask: 'superwhisper', pricing: 'freemium', priceNote: 'Free / $8/mo', caps: ['byok', 'local-llm', 'offline-local'] },
      { id: 'boltai', name: 'BoltAI', developer: 'Daniel Nguyen', brewCask: 'boltai', pricing: 'one-time-buyout', priceNote: '$47 buyout', caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
      { id: 'mindmac', name: 'MindMac', developer: 'MindMac', brewCask: 'mindmac', pricing: 'one-time-buyout', priceNote: 'Free / $35', caps: ['byok', 'local-llm', 'offline-local'] },
      { id: 'elephas', name: 'Elephas', developer: 'Kamban', brewCask: 'elephas', pricing: 'subscription', priceNote: '$9/mo', caps: ['byok', 'local-llm', 'offline-local'] },
      { id: 'opencode', name: 'OpenCode', developer: 'Anomaly', brewCask: 'opencode-desktop', pricing: 'free-oss', priceNote: 'Free (MIT)', openSource: true, caps: ['byok', 'local-llm', 'mcp-tools', 'offline-local'] },
    ],
  },
];

async function main() {
  const casksRaw = JSON.parse(await readFile('/tmp/brew-casks.json', 'utf8')) as BrewCask[];
  const byToken = new Map(casksRaw.map((c) => [c.token, c]));

  let totalApps = 0;
  const missingCasks: string[] = [];

  for (const cat of CATEGORIES) {
    await mkdir(join(REPO_ROOT, 'categories'), { recursive: true });
    await writeFile(
      join(REPO_ROOT, 'categories', `${cat.spec.id}.yaml`),
      stringifyYaml(cat.spec),
      'utf8'
    );

    const appDir = join(REPO_ROOT, 'apps', cat.spec.id);
    await mkdir(appDir, { recursive: true });

    for (const seed of cat.apps) {
      const cask = seed.brewCask ? byToken.get(seed.brewCask) : undefined;
      if (seed.brewCask && !cask) {
        missingCasks.push(`${cat.spec.id}/${seed.id}: ${seed.brewCask}`);
      }

      const inferredLocalPaths: string[] = [...(seed.localPaths ?? [])];
      if (cask?.artifacts) {
        for (const art of cask.artifacts) {
          const apps = art.app as Array<string | { target?: string }> | undefined;
          if (Array.isArray(apps)) {
            for (const a of apps) {
              const appName = typeof a === 'string' ? a : a?.target;
              if (appName && appName.endsWith('.app')) {
                const candidate = `/Applications/${appName.split('/').pop()}`;
                if (!inferredLocalPaths.includes(candidate)) {
                  inferredLocalPaths.push(candidate);
                }
              }
            }
          }
        }
      }

      const capMap: Record<string, boolean> = {};
      for (const capDef of cat.spec.capabilities) {
        capMap[capDef.id] = seed.caps.includes(capDef.id);
      }

      const appSpec: AppSpec = {
        id: seed.id,
        category: cat.spec.id,
        name: seed.name ?? cask?.name?.[0] ?? seed.id,
        developer: seed.developer,
        website: seed.website ?? cask?.homepage ?? 'https://formulae.brew.sh',
        pricing: seed.pricing,
        priceNote: seed.priceNote,
        openSource: seed.openSource ?? seed.pricing === 'free-oss',
        install: {
          ...(seed.brewCask && cask ? { brewCask: seed.brewCask } : {}),
          ...(inferredLocalPaths.length > 0 ? { localPaths: inferredLocalPaths } : {}),
        },
        capabilities: capMap,
      };

      await writeFile(join(appDir, `${seed.id}.yaml`), stringifyYaml(appSpec), 'utf8');
      totalApps += 1;
    }
  }

  console.log(`Seeded ${CATEGORIES.length} categories, ${totalApps} apps.`);
  if (missingCasks.length > 0) {
    console.warn('Missing casks:', missingCasks);
  }
}

await main();
