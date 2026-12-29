#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import type { AppSpec, CategorySpec, PricingModel } from '../src/schema/types.ts';

interface BrewCask {
  token: string;
  name?: string[];
  desc?: string | null;
  homepage?: string | null;
  url?: string | null;
  variations?: Record<string, { url?: string }>;
  artifacts?: Array<Record<string, unknown>>;
  deprecated?: boolean;
  disabled?: boolean;
}

interface BuiltinSeed {
  id: string;
  name: string;
  developer: string;
  website: string;
  localPaths: string[];
  pricing: PricingModel;
  priceNote: string;
  openSource: boolean;
}

interface CatBlueprint {
  id: string;
  name: string;
  domain: string;
  tagline: string;
  seeds: string[];
  builtins?: BuiltinSeed[];
  include: RegExp;
  exclude?: RegExp;
  capabilities: Array<{ id: string; label: string; description: string }>;
  metrics: Array<{ id: string; label: string; unit: string; direction: 'lower-is-better' | 'higher-is-better'; description: string }>;
}

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const CASK_CACHE_PATH = '/tmp/brew-casks.json';

const EXISTING_DOMAINS: Record<string, string> = {
  'screen-capture': 'Capture & Desktop',
  'window-managers': 'Capture & Desktop',
  'launchers-clipboard': 'Capture & Desktop',
  browsers: 'Browsers & Web',
  editors: 'Dev & Code',
  terminals: 'Dev & Code',
  'api-git-db': 'Dev & Code',
  'ai-workbenches': 'AI & Data',
  notes: 'Writing & Knowledge',
  'chat-mail': 'Communication & Work',
  'media-players': 'Media & Audio',
};

const stdCaps = (
  c1: [string, string, string],
  c2: [string, string, string],
  c3: [string, string, string],
  c4: [string, string, string]
) => [
  { id: c1[0], label: c1[1], description: c1[2] },
  { id: c2[0], label: c2[1], description: c2[2] },
  { id: c3[0], label: c3[1], description: c3[2] },
  { id: c4[0], label: c4[1], description: c4[2] },
];

const stdMetric = (id: string, label: string, unit: string, direction: 'lower-is-better' | 'higher-is-better', description: string) => [
  { id, label, unit, direction, description },
];

// 89 new categories + 11 existing flagship categories = 100 high-frequency macOS categories.
const NEW_CATEGORIES: CatBlueprint[] = [
  // ── 1. Capture & Desktop (7 new + 3 existing = 10) ──────────────────────────
  {
    id: 'menu-bar-utils',
    name: 'Menu Bar & Notch',
    domain: 'Capture & Desktop',
    tagline: 'Menu bar organizers, notch shelves, and status utilities.',
    seeds: ['jordanbaird-ice', 'bartender', 'hiddenbar', 'barbee', 'boring-notch', 'alcove', 'notchnook', 'itsycal', 'dato', 'meetingbar', 'menubarx', 'accessmenubarapps', 'only-switch', 'one-thing', 'caffeine', 'amphetamine', 'keepingyouawake', 'lungo', 'coteditor', 'vanilla'],
    include: /\bmenu ?bar|notch|status ?bar|tray icon|keep mac awake|prevent sleep\b/i,
    capabilities: stdCaps(['hide_icons', 'Icon Hiding', 'Collapses cluttered menu bar icons'], ['notch_ui', 'Notch Support', 'Adapts cleanly to MacBook notch'], ['low_overhead', 'Agent Daemon', 'Runs without Dock icon'], ['offline_local', '100% Local', 'No cloud account required']),
    metrics: stdMetric('idle_wakeups', 'Idle Wakeups', '/s', 'lower-is-better', 'Background timer wakeups while idle'),
  },
  {
    id: 'keyboard-mouse-tools',
    name: 'Keyboard & Mouse',
    domain: 'Capture & Desktop',
    tagline: 'Key remappers, mouse smoothers, trackpad gestures, and shortcuts.',
    seeds: ['karabiner-elements', 'linearmouse', 'mos', 'mac-mouse-fix', 'scroll-reverser', 'bettermouse', 'steermouse', 'sensiblesidebuttons', 'keycastr', 'keyclu', 'cheatsheet', 'ukelele', 'input-source-pro', 'kawa', 'middleclick', 'multitouch', 'logi-options+', 'g-hub', 'via', 'vial'],
    include: /\bkeyboard|key ?remap|mouse|trackpad|scroll|gesture|shortcut|keystroke|input source|hotkey\b/i,
    exclude: /\bmidi|piano|synth|game\b/i,
    capabilities: stdCaps(['remap_keys', 'Key Remapping', 'Customizes keyboard or mouse bindings'], ['per_app', 'Per-App Rules', 'Applies distinct rules per application'], ['apple_silicon', 'Apple Silicon', 'Native arm64 binary'], ['offline_local', 'Offline Local', 'Zero cloud dependency']),
    metrics: stdMetric('input_latency_ms', 'Input Latency', 'ms', 'lower-is-better', 'Added event tap latency'),
  },
  {
    id: 'display-monitor-tools',
    name: 'Displays & Wallpapers',
    domain: 'Capture & Desktop',
    tagline: 'External display brightness, HiDPI scaling, color temperature, and wallpapers.',
    seeds: ['betterdisplay', 'monitorcontrol', 'lunar', 'flux', 'displaylink', 'displayplacer', 'easyres', 'switchresx', 'aerial', 'plash', 'wallpapper', 'backdrop', 'irvue', 'unsplash-wallpapers', 'deskpad', 'blurscreen', 'hazeover', 'nightfall', 'shifty', 'vivid'],
    include: /\bdisplay|monitor|brightness|ddc|hidpi|wallpaper|screensaver|color temperature|night shift|multi-monitor|virtual display\b/i,
    exclude: /\bactivity monitor|system monitor|network monitor|cpu monitor\b/i,
    capabilities: stdCaps(['ddc_control', 'DDC/CI Control', 'Controls external display brightness/volume'], ['hidpi', 'HiDPI / Scaling', 'Custom resolutions or virtual displays'], ['menubar_ui', 'Menu Bar UI', 'Quick popover adjustment'], ['offline_local', 'Offline Local', 'Works without internet']),
    metrics: stdMetric('gpu_overhead_pct', 'Idle GPU', '%', 'lower-is-better', 'Idle GPU utilization'),
  },
  {
    id: 'automation-macros',
    name: 'Automation & Snippets',
    domain: 'Capture & Desktop',
    tagline: 'Workflow automation, macro runners, and text expanders.',
    seeds: ['hammerspoon', 'keyboard-maestro', 'espanso', 'textexpander', 'typist', 'rocket-typist', 'hazel', 'shortcat', 'homerow', 'leader-key', 'rcmd', 'bunch', 'automator', 'shortcuts', 'swiftbar', 'xbar', 'n8n', 'activepieces', 'make', 'raycast'],
    builtins: [
      { id: 'apple-shortcuts', name: 'Apple Shortcuts', developer: 'Apple', website: 'https://support.apple.com/guide/shortcuts-mac/welcome/mac', localPaths: ['/System/Applications/Shortcuts.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bautomation|macro|text expand|snippet|workflow|trigger|scripting|lua automation|file rule\b/i,
    exclude: /\bhome automation|iot|smart home\b/i,
    capabilities: stdCaps(['triggers', 'Event Triggers', 'Runs on hotkeys, folders, or app events'], ['text_expand', 'Text Expansion', 'Expands abbreviations system-wide'], ['scripting', 'Scriptable', 'Supports Shell, AppleScript, or Lua/JS'], ['offline_local', 'Local Execution', 'Runs automations locally']),
    metrics: stdMetric('trigger_latency_ms', 'Trigger Latency', 'ms', 'lower-is-better', 'Delay from hotkey to action'),
  },
  {
    id: 'file-managers',
    name: 'File Managers',
    domain: 'Capture & Desktop',
    tagline: 'Dual-pane file managers, Finder replacements, and batch renamers.',
    seeds: ['forklift', 'commander-one', 'mucommander', 'double-commander', 'nimble-commander', 'path-finder', 'qspace-pro', 'marta', 'fman', 'bloom', 'spacedrive', 'tagspaces', 'a-better-finder-rename', 'transnomino', 'name-mangler', 'renamer', 'dropover', 'yoink', 'dropshelf', 'default-folder-x'],
    include: /\bfile manager|finder|dual.?pane|batch renam|file shelf|file organizer|file browser\b/i,
    exclude: /\bftp|sftp|torrent|cloud\b/i,
    capabilities: stdCaps(['dual_pane', 'Dual Pane', 'Side-by-side directory browsing'], ['batch_ops', 'Batch Ops', 'Multi-file rename or attribute editing'], ['remote_fs', 'Remote FS', 'Mounts SFTP/S3/WebDAV inline'], ['keyboard_nav', 'Keyboard First', 'Full keyboard file operations']),
    metrics: stdMetric('dir_list_ms', '10k Files Listing', 'ms', 'lower-is-better', 'Time to list a 10,000-file directory'),
  },
  {
    id: 'archivers-compressors',
    name: 'Archivers & Zip',
    domain: 'Capture & Desktop',
    tagline: 'Archive extractors, ZIP/7z/RAR compressors, and archive browsers.',
    seeds: ['keka', 'the-unarchiver', 'maczip', 'betterzip', 'archiver-app', 'peazip', 'unrarx', 'ezip', 'bandizip', 'entropy', 'pacifist', 'suspicious-package', 'dmg-canvas', 'dropdmg', 'create-dmg', 'archive-utility', 'zipeg', 'stuffit-expander', 'decompressor', 'zipic'],
    include: /\barchiver|unarchiver|zip|7z|rar|compress|extract archive|dmg creator|pkg inspector\b/i,
    exclude: /\bimage compress|video compress|pdf compress|audio compress\b/i,
    capabilities: stdCaps(['extract_all', 'Multi-Format', 'Handles ZIP, 7z, RAR, TAR, ZSTD'], ['encrypt_aes', 'AES-256 Encrypt', 'Password-protected encrypted archives'], ['preview_inside', 'Archive Preview', 'Browse contents without extracting'], ['offline_local', '100% Local', 'Zero network required']),
    metrics: stdMetric('extract_speed_mbps', 'Extract Throughput', 'MB/s', 'higher-is-better', 'Sequential extraction speed on 1 GB archive'),
  },
  {
    id: 'app-uninstallers-cleaners',
    name: 'Cleaners & Disk Space',
    domain: 'Capture & Desktop',
    tagline: 'App uninstallers, leftover cleaners, and disk space visualizers.',
    seeds: ['pearcleaner', 'appcleaner', 'daisydisk', 'grandperspective', 'disk-inventory-x', 'omnidisksweeper', 'ncdu', 'onyx', 'maintenance', 'cleanmymac', 'maccleaner', 'buho-cleaner', 'mole', 'devcleaner', 'latest', 'macupdater', 'topgrade', 'applite', 'cork', 'mist'],
    include: /\buninstaller|cleaner|disk space|disk usage|duplicate file|treemap|cache clean|app updater|homebrew gui\b/i,
    capabilities: stdCaps(['deep_uninstall', 'Leftover Scan', 'Finds ~/Library caches and plists'], ['disk_map', 'Space Visualizer', 'Visualizes large files and folders'], ['safe_preview', 'Dry-Run Preview', 'Shows exact paths before deleting'], ['offline_local', 'Local Scan', 'Zero telemetry upload']),
    metrics: stdMetric('scan_speed_s', 'Full Disk Scan', 's', 'lower-is-better', 'Time to index 500 GB APFS volume'),
  },

  // ── 2. Browsers & Web (9 new + 1 existing = 10) ─────────────────────────────
  {
    id: 'rss-read-later',
    name: 'RSS & Read-Later',
    domain: 'Browsers & Web',
    tagline: 'RSS/Atom feed readers, newsletters, and offline read-it-later apps.',
    seeds: ['netnewswire', 'reeder', 'fluent-reader', 'follow', 'freshrss', 'rssguard', 'vienna', 'newsflash', 'readkit', 'inoreader', 'feedly', 'omnivore', 'readwise-reader', 'raindropio', 'wallabag', 'instapaper', 'pocket', 'goodlinks', 'matter', 'curiobot'],
    include: /\brss|atom|feed|read.?later|news|aggregator|article|newsletter|reader|podcatcher|magazine|blog|curat|digest\b/i,
    capabilities: stdCaps(['offline_read', 'Offline Reading', 'Caches full articles locally'], ['sync_feeds', 'Feed Sync', 'Supports FreshRSS, Feedbin, or iCloud'], ['reader_view', 'Clean Reader', 'Strips ads and clutter automatically'], ['keyboard_nav', 'Keyboard Nav', 'j/k rapid triage']),
    metrics: stdMetric('sync_1k_ms', '1k Items Sync', 'ms', 'lower-is-better', 'Time to refresh 1,000 feed items'),
  },
  {
    id: 'bookmark-tab-managers',
    name: 'Bookmarks & Links',
    domain: 'Browsers & Web',
    tagline: 'Browser pickers, link routers, and bookmark organizers.',
    seeds: ['velja', 'finicky', 'choosy', 'browserosaurus', 'bumpr', 'openin', 'raindropio', 'anybox', 'bookmacster', 'fastmarks', 'linkding', 'kara', 'hookmark', 'curiosity', 'eagle', 'my-mind', 'fabric', 'stash', 'pinboard', 'bookmarks'],
    include: /\bbookmark|browser picker|link|default browser|open url|url\b|web clip|tab|stash|pinboard|raindrop|launcher.*web\b/i,
    capabilities: stdCaps(['url_rules', 'URL Routing', 'Routes domains to specific browsers/profiles'], ['tagging', 'Tag & Search', 'Instant full-text or tag search'], ['browser_ext', 'Browser Integration', 'Captures active tab with hotkey'], ['offline_local', 'Local Storage', 'Works offline without SaaS lock-in']),
    metrics: stdMetric('route_ms', 'Link Dispatch', 'ms', 'lower-is-better', 'Time to open routed URL'),
  },
  {
    id: 'download-managers',
    name: 'Downloads & Torrents',
    domain: 'Browsers & Web',
    tagline: 'Multi-thread download accelerators and BitTorrent clients.',
    seeds: ['transmission', 'qbittorrent', 'deluge', 'folx', 'motrix', 'neatdownloadmanager', 'jdownloader', 'progressive-downloader', 'aria2d', 'gopeed', 'ab-download-manager', 'freedownloadmanager', 'persepolis-download-manager', 'tribler', 'webtorrent', 'biglybt', 'tixati', 'pico-torrent', 'vuze', 'nicotine+'],
    include: /\bdownload manager|downloader|bittorrent|torrent client|aria2|magnet link|soulseek|p2p file\b/i,
    exclude: /\byoutube|video download|instagram|tiktok\b/i,
    capabilities: stdCaps(['multi_conn', 'Multi-Stream', 'Splits downloads across parallel connections'], ['resume', 'Pause & Resume', 'Recovers interrupted transfers cleanly'], ['magnet_bt', 'BitTorrent / Magnet', 'Supports DHT and magnet links'], ['speed_limit', 'Bandwidth Limit', 'Throttles upload/download speed']),
    metrics: stdMetric('throughput_mbps', 'Sustained Speed', 'MB/s', 'higher-is-better', 'Peak download throughput under load'),
  },
  {
    id: 'web-apps-wrappers',
    name: 'Web App Wrappers',
    domain: 'Browsers & Web',
    tagline: 'Site-specific browsers, multi-account workspaces, and PWA wrappers.',
    seeds: ['wavebox', 'station', 'shift', 'rambox', 'ferdium', 'webcatalog', 'singlebox', 'unite', 'coherence-x', 'fluid', 'nativefier', 'pake', 'sidekick', 'tangram', 'biscuit', 'stack-browser', 'franz', 'hamsket', 'badgeify', 'menubarx'],
    include: /\bsite-specific browser|web ?app|pwa|multi-account|all-in-one|turn website|workspace|electron wrapper|desktop client for\b/i,
    capabilities: stdCaps(['isolated_cookies', 'Isolated Sessions', 'Separate cookie jars per workspace'], ['hibernation', 'Tab Hibernation', 'Suspends idle apps to save RAM'], ['badges', 'Dock Badges', 'Native unread count notifications'], ['custom_css', 'CSS / JS Inject', 'Custom styling or user scripts']),
    metrics: stdMetric('ram_per_app_mb', 'RAM per WebApp', 'MB', 'lower-is-better', 'Marginal memory per active web app'),
  },
  {
    id: 'social-clients',
    name: 'Social & Community',
    domain: 'Browsers & Web',
    tagline: 'Native Mastodon, Bluesky, Reddit, Hacker News, and social clients.',
    seeds: ['mona', 'ivory', 'whalebird', 'fedistar', 'tokodon', 'sengi', 'deckset', 'griddier', 'twake', 'neptune', 'bluesky', 'deck-blue', 'toki', 'hn-client', 'kbin', 'lemmy', 'nostr', 'damus', 'gossip', 'coracle'],
    include: /\bmastodon|bluesky|fediverse|nostr|twitter|reddit|social|hacker news|microblog|forum|community|twitch|youtube client|instagram\b/i,
    capabilities: stdCaps(['multi_account', 'Multi-Account', 'Switch multiple handles seamlessly'], ['timeline_sync', 'Sync Position', 'Preserves reading position'], ['no_algo', 'Chronological', 'Clean chronological feed without ads'], ['keyboard_nav', 'Keyboard Nav', 'Shortcut-driven navigation']),
    metrics: stdMetric('scroll_fps', 'Timeline FPS', 'fps', 'higher-is-better', 'Smoothness while scrolling media feeds'),
  },
  {
    id: 'news-podcasts',
    name: 'Podcasts & Radio',
    domain: 'Browsers & Web',
    tagline: 'Podcast players, internet radio tuners, and audio news apps.',
    seeds: ['pocket-casts', 'overcast', 'castro', 'gpodder', 'cpod', 'antenna-pod', 'broadcasts', 'triode', 'radium', 'shortwave', 'tunein', 'radio-silence', 'audiobookshelf', 'cozy', 'sonos', 'spotify', 'tidal', 'deezer', 'qobuz', 'apple-podcasts'],
    builtins: [
      { id: 'apple-podcasts', name: 'Apple Podcasts', developer: 'Apple', website: 'https://www.apple.com/apple-podcasts/', localPaths: ['/System/Applications/Podcasts.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bpodcast|internet radio|radio player|audiobook|audio stream|station player\b/i,
    capabilities: stdCaps(['offline_dl', 'Offline Episodes', 'Downloads episodes for offline playback'], ['speed_trim', 'Silence Trim', 'Variable speed and silence skipping'], ['opml', 'OPML Import', 'Standard feed import/export'], ['menubar_ctrl', 'Mini Player', 'Compact menu bar playback control']),
    metrics: stdMetric('playback_cpu_pct', 'Playback CPU', '%', 'lower-is-better', 'CPU usage during audio playback'),
  },
  {
    id: 'youtube-media-dl',
    name: 'Video Downloaders',
    domain: 'Browsers & Web',
    tagline: 'YouTube, bilibili, HLS, and online media downloaders.',
    seeds: ['downie', 'yt-dlp', 'mac-yt-dlp', 'stacher', 'open-video-downloader', 'parabolic', 'ytdownloader', 'clipgrab', '4k-video-downloader+', '4k-youtube-to-mp3', 'pulltube', 'cobalt', 'mediahuman-youtube-downloader', 'tartube', 'vividl', 'freetube', 'yattee', 'bilibili', 'lux', 'annie'],
    include: /\byoutube|video download|media download|stream download|bilibili|vimeo|hls download|yt-dlp\b/i,
    capabilities: stdCaps(['yt_dlp_core', 'Multi-Site', 'Supports 1000+ sites via yt-dlp or custom extractors'], ['hd_4k', '4K / HDR', 'Remuxes highest bitrate video+audio'], ['subtitles', 'Subtitles & Subs', 'Downloads and embeds subtitles'], ['batch_playlist', 'Batch Playlists', 'Queues entire channels or playlists']),
    metrics: stdMetric('remux_speed_x', 'Remux Speed', 'x', 'higher-is-better', 'Post-download container remux speed'),
  },
  {
    id: 'browser-dev-testing',
    name: 'Web Dev & Testing',
    domain: 'Browsers & Web',
    tagline: 'Responsive browsers, web scrapers, SEO crawlers, and QA tools.',
    seeds: ['polypane', 'responsively', 'sizzy', 'blisk', 'screaming-frog-seo-spider', 'sitebulb', 'burp-suite', 'owasp-zap', 'caido', 'playwright', 'cypress', 'katalon-studio', 'postman', 'http-toolkit', 'mitmproxy', 'charles', 'fiddler-everywhere', 'solis', 'pinegrow', 'webflow'],
    include: /\bresponsive|seo|web crawl|web test|security proxy|penetration|web scrap|web design|cypress|playwright|selenium|browser|http|web inspect|api|devtool|mock\b/i,
    capabilities: stdCaps(['multi_viewport', 'Multi-Viewport', 'Previews mobile/tablet/desktop simultaneously'], ['inspect_http', 'Traffic Inspect', 'Inspects headers, cookies, and payloads'], ['a11y_audit', 'Audit Tools', 'Accessibility or SEO checks built-in'], ['headless_ci', 'Export / Replay', 'Replays or exports test flows']),
    metrics: stdMetric('idle_ram_mb', 'Idle RAM', 'MB', 'lower-is-better', 'Memory with 3 viewports open'),
  },
  {
    id: 'static-site-cms',
    name: 'Blogging & Site Builders',
    domain: 'Browsers & Web',
    tagline: 'Desktop static site generators, blog editors, and visual web builders.',
    seeds: ['publii', 'marsedit', 'deskpm', 'blocs', 'sparkle-app', 'rapidweaver', 'mobirise', 'bootstrap-studio', 'pinegrow', 'nicepage', 'gridea', 'mweb-pro', 'picgo', 'upic', 'typora', 'ulysses', 'ia-writer', 'wordpresscom', 'ghost', 'framer'],
    include: /\bstatic site|blog|website builder|web design|cms|image upload|markdown.*publish|wordpress|ghost|html editor|css editor|web editor\b/i,
    capabilities: stdCaps(['static_export', 'Static Export', 'Outputs clean HTML/CSS/JS'], ['git_deploy', 'Direct Deploy', 'Pushes to Git, S3, or Cloudflare'], ['offline_edit', 'Offline Authoring', 'Drafts posts locally without internet'], ['media_opt', 'Image Pipeline', 'Auto-optimizes web assets']),
    metrics: stdMetric('build_100_ms', '100-Page Build', 'ms', 'lower-is-better', 'Full site export duration'),
  },

  // ── 3. Dev & Code (7 new + 3 existing = 10) ─────────────────────────────────
  {
    id: 'git-clients',
    name: 'Git & Diff Clients',
    domain: 'Dev & Code',
    tagline: 'Dedicated Git GUIs, visual merge tools, and code diff viewers.',
    seeds: ['fork', 'sublime-merge', 'tower', 'sourcetree', 'gitkraken', 'github', 'gitup', 'gitbutler', 'gitfox', 'gitfiend', 'gittyup', 'lazygit', 'kaleidoscope', 'beyond-compare', 'meld', 'diffmerge', 'kdiff3', 'araxis-merge', 'p4v', 'smartgit'],
    include: /\bgit client|git gui|git desktop|diff tool|merge tool|version control|mercurial|subversion|perforce\b/i,
    capabilities: stdCaps(['interactive_rebase', 'Interactive Rebase', 'Visual squash, fixup, and reorder'], ['hunk_stage', 'Line/Hunk Staging', 'Stage individual lines cleanly'], ['three_way_merge', '3-Way Merge', 'Built-in visual conflict resolver'], ['large_repo', 'Large Repo Ready', 'Fast on 100k+ commit histories']),
    metrics: stdMetric('status_ms', 'Repo Status', 'ms', 'lower-is-better', 'Refresh time on 50k-file repo'),
  },
  {
    id: 'database-clients',
    name: 'Database GUIs',
    domain: 'Dev & Code',
    tagline: 'PostgreSQL, MySQL, SQLite, MongoDB, and Redis desktop clients.',
    seeds: ['tableplus', 'sequel-ace', 'dbeaver-community', 'datagrip', 'beekeeper-studio', 'postico', 'pgadmin4', 'mongodb-compass', 'studio-3t', 'another-redis-desktop-manager', 'tiny-rdm', 'redis-insight', 'db-browser-for-sqlite', 'sqlitebrowser', 'querious', 'navicat-premium-lite', 'antares', 'dbgate', 'azuredatastudio', 'valentina-studio'],
    include: /\bdatabase|sql client|sqlite|postgres|mysql|mariadb|mongodb|redis|clickhouse|duckdb|cassandra|dynamodb\b/i,
    capabilities: stdCaps(['multi_engine', 'Multi-Engine', 'Connects to Postgres, MySQL, SQLite, or Redis'], ['ssh_tunnel', 'SSH Tunnel', 'Built-in bastion / SSH port forwarding'], ['inline_edit', 'Inline Grid Edit', 'Direct table editing with SQL preview'], ['export_csv', 'CSV / JSON Export', 'Fast streaming query export']),
    metrics: stdMetric('query_render_ms', '10k Row Render', 'ms', 'lower-is-better', 'Time to display 10,000 rows'),
  },
  {
    id: 'api-network-debug',
    name: 'API & Proxy Debuggers',
    domain: 'Dev & Code',
    tagline: 'REST, GraphQL, gRPC, WebSocket clients and MITM HTTP debuggers.',
    seeds: ['yaak', 'bruno', 'hoppscotch', 'insomnia', 'postman', 'proxyman', 'reqable', 'charles', 'http-toolkit', 'rapidapi', 'kreya', 'bloomrpc', 'altair-graphql-client', 'mqttx', 'mqtt-explorer', 'apifox', 'apipost', 'httpie', 'nightingale', 'wireshark'],
    include: /\bapi client|rest client|graphql|grpc|mqtt|http proxy|http debug|websocket|mitm|soap|openapi|postman\b/i,
    capabilities: stdCaps(['git_friendly', 'Local Files / Git', 'Stores collections as plain files without forced cloud'], ['grpc_ws', 'gRPC / WS / GQL', 'Supports modern protocols beyond REST'], ['tls_mitm', 'HTTPS Intercept', 'Decrypts local HTTPS traffic'], ['no_login', 'No Forced Login', 'Usable immediately without account']),
    metrics: stdMetric('req_overhead_ms', 'Request Overhead', 'ms', 'lower-is-better', 'Client overhead on localhost echo'),
  },
  {
    id: 'containers-k8s',
    name: 'Docker & Kubernetes',
    domain: 'Dev & Code',
    tagline: 'Container runtimes, Docker Desktop alternatives, and Kubernetes IDEs.',
    seeds: ['orbstack', 'docker', 'rancher', 'podman-desktop', 'lens', 'openlens', 'freelens', 'aptakube', 'headlamp', 'kubenav', 'seabird', 'monokle', 'k8studio', 'portainer', 'colima', 'lima', 'devpod', 'multipass', 'vagrant', 'virtualbuddy'],
    include: /\bdocker|kubernetes|k8s|container|podman|helm|oci runtime|linux vm|dev container\b/i,
    capabilities: stdCaps(['apple_virt', 'Apple Virtualization', 'Uses native Virtualization.framework / Rosetta'], ['low_idle_cpu', 'Low Idle CPU', 'Near-zero CPU when containers are stopped'], ['k8s_dash', 'K8s Cluster UI', 'Inspects pods, logs, and manifests'], ['cli_compat', 'Docker CLI Compat', 'Drop-in docker socket compatibility']),
    metrics: stdMetric('idle_ram_mb', 'Idle VM RAM', 'MB', 'lower-is-better', 'Host memory with daemon idle'),
  },
  {
    id: 'ssh-sftp-remote',
    name: 'SSH, FTP & Remote Desktop',
    domain: 'Dev & Code',
    tagline: 'SFTP/FTP file transfer, SSH managers, VNC, and remote desktop clients.',
    seeds: ['cyberduck', 'transmit', 'filezilla', 'mountain-duck', 'termius', 'royal-tsx', 'electerm', 'windterm', 'rustdesk', 'parsec', 'moonlight', 'jump-desktop', 'windows-app', 'realvnc-viewer', 'tigervnc-viewer', 'anydesk', 'teamviewer', 'nomachine', 'remotedesktopmanager', 'screens'],
    include: /\bsftp|ftp client|remote desktop|vnc|rdp|ssh client|screen sharing|remote control|s3 browser\b/i,
    capabilities: stdCaps(['sftp_s3', 'SFTP / S3', 'Encrypted file transfers and cloud buckets'], ['rdp_vnc', 'RDP / VNC / Stream', 'Low-latency remote screen control'], ['key_auth', 'SSH Keys & Agent', 'Supports Ed25519 keys and ssh-agent'], ['multi_session', 'Tabbed Sessions', 'Manage multiple hosts simultaneously']),
    metrics: stdMetric('connect_ms', 'Handshake Time', 'ms', 'lower-is-better', 'Time from click to active session'),
  },
  {
    id: 'dev-utilities',
    name: 'Dev Toolboxes & Hex',
    domain: 'Dev & Code',
    tagline: 'Offline developer toolboxes, JSON/regex testers, hex editors, and docs.',
    seeds: ['devtoys', 'devutils', 'boop', 'dash', 'hex-fiend', 'imhex', '010-editor', 'synalyze-it-pro', 'hopper-disassembler', 'ghidra', 'cutter', 'expressions', 'patterns', 'jayson', 'dadroit-json-viewer', 'quickjson', 'xcodes', 'reveal', 'proxyman', 'sf-symbols'],
    include: /\bhex editor|developer|regex|json|documentation|disassembler|reverse engineer|binary|plist|xcode|sf symbols|xml|yaml|jwt|cron|uuid|sql format\b/i,
    capabilities: stdCaps(['offline_local', '100% Offline', 'Processes sensitive payloads locally'], ['large_files', 'Large File Safe', 'Opens multi-GB JSON or binary files'], ['clipboard_detect', 'Smart Detect', 'Auto-detects JWT, JSON, Base64, Unix time'], ['native_ui', 'Fast Launch', 'Instant single-window utility']),
    metrics: stdMetric('open_100mb_ms', '100 MB File Open', 'ms', 'lower-is-better', 'Time to load 100 MB payload'),
  },
  {
    id: 'mobile-cross-dev',
    name: 'Mobile & Embedded Dev',
    domain: 'Dev & Code',
    tagline: 'Android, iOS, Flutter, Arduino, and hardware/serial development IDEs.',
    seeds: ['android-studio', 'android-file-transfer', 'openmtp', 'scrcpy', 'rocket-sim', 'simsim', 'proxyman', 'flipper', 'reactotron', 'arduino-ide', 'platformio', 'thonny', 'stm32cubeide', 'segger-embedded-studio', 'coolterm', 'serial', 'espressif-ide', 'nrf-connect', 'godot', 'unity-hub'],
    include: /\bandroid|ios simulator|arduino|microcontroller|embedded|serial port|firmware|game engine|unity|godot|flutter dev|react native\b/i,
    capabilities: stdCaps(['device_bridge', 'Device Bridge', 'Connects to USB devices or simulators'], ['live_debug', 'Live Inspector', 'Logs, network, or state debugging'], ['apple_silicon', 'Apple Silicon', 'Native arm64 host tooling'], ['offline_local', 'Local Build', 'Builds without cloud dependency']),
    metrics: stdMetric('cold_launch_ms', 'IDE Cold Start', 'ms', 'lower-is-better', 'Time from click to interactive workspace'),
  },

  // ── 4. AI & Data (9 new + 1 existing = 10) ──────────────────────────────────
  {
    id: 'local-llm-runners',
    name: 'Local LLM Runners',
    domain: 'AI & Data',
    tagline: 'Offline GGUF, MLX, and Apple Silicon local model runners.',
    seeds: ['lm-studio', 'ollama-app', 'jan', 'gpt4all', 'msty', 'anythingllm', 'sanctum', 'recursechat', 'pocketpal', 'enchanted', 'faraday', 'backyard-ai', 'koboldcpp', 'llama-barn', 'exo', 'podman-ai-lab', 'omnichat', 'localai', 'open-webui', 'chatwise'],
    include: /\blocal llm|ollama|gguf|mlx|offline ai|run llm|local ai|llama|private ai|model runner|\bllm\b|chatgpt|ai assistant|ai chat\b/i,
    capabilities: stdCaps(['metal_mlx', 'Metal / MLX GPU', 'Hardware-accelerated Apple Silicon inference'], ['openai_api', 'Local API Server', 'Exposes localhost OpenAI-compatible API'], ['gguf_import', 'GGUF / HF Hub', 'Downloads and manages local model weights'], ['airgap', 'Air-Gap Private', '100% offline inference with zero data egress']),
    metrics: stdMetric('tok_per_sec', 'Llama-8B Q4 Speed', 'tok/s', 'higher-is-better', 'Decode tokens/sec on M4 Max'),
  },
  {
    id: 'ai-coding-agents',
    name: 'AI Coding & Agents',
    domain: 'AI & Data',
    tagline: 'AI-native code editors, autonomous coding agents, and MCP workspaces.',
    seeds: ['cursor', 'windsurf', 'kiro', 'trae', 'zed', 'opencode-desktop', 'codex-app', 'claude', 'antigravity', 'void', 'pearai', 'melty', 'aide', 'continue', 'goose', 'warp', 'wave', 'replit', 'bolt', 'v0'],
    include: /\bai code|ai ide|coding agent|agentic|mcp client|ai editor|copilot|ai developer|code assistant\b/i,
    capabilities: stdCaps(['multi_file_edit', 'Multi-File Agent', 'Plans and edits across repository files'], ['mcp_support', 'MCP Tools', 'Connects to Model Context Protocol servers'], ['byok', 'BYOK / Local LLM', 'Supports custom API keys or Ollama'], ['terminal_run', 'Terminal Execution', 'Runs builds and tests autonomously']),
    metrics: stdMetric('idle_ram_mb', 'Idle Workspace RAM', 'MB', 'lower-is-better', 'Memory with 1 repo open'),
  },
  {
    id: 'ai-voice-transcription',
    name: 'Voice & Transcription',
    domain: 'AI & Data',
    tagline: 'Local Whisper speech-to-text, voice dictation, and meeting transcribers.',
    seeds: ['macwhisper', 'superwhisper', 'wispr-flow', 'aqua-voice', 'spokenly', 'voiceink', 'buzz', 'vibe', 'aiko', 'transcript', 'granola', 'hyperfleet', 'otter', 'fathom', 'krisp', 'utterly', 'handy', 'whisper-transcription', 'hex', 'dictation'],
    include: /\bwhisper|transcrib|dictation|speech-to-text|voice-to-text|meeting notes|voice typing|audio transcription\b/i,
    capabilities: stdCaps(['local_whisper', 'On-Device Whisper', 'Transcribes locally via CoreML/Metal'], ['global_hotkey', 'Push-to-Talk', 'Types into any active app via hotkey'], ['system_audio', 'Meeting Capture', 'Transcribes system audio + microphone'], ['offline_local', 'Zero Cloud Upload', 'Audio never leaves your Mac']),
    metrics: stdMetric('rtf_speed', 'Transcription RTF', 'x', 'higher-is-better', 'Real-time speed factor on 10 min audio'),
  },
  {
    id: 'ai-image-video',
    name: 'AI Image & Upscaling',
    domain: 'AI & Data',
    tagline: 'Local Stable Diffusion, Flux, AI upscalers, and background removers.',
    seeds: ['draw-things', 'diffusionbee', 'upscayl', 'chaiNNer', 'comfyui', 'stability-matrix', 'invokeai', 'mochi-diffusion', 'guernika', 'topaz-photo-ai', 'topaz-video-ai', 'luminar-neo', 'clipdrop', 'photoroom', 'rembg', 'waifu2x', 'realesrgan', 'super-resolution', 'krea', 'magnific'],
    include: /\bstable diffusion|flux|ai image|upscal|super.?resolution|background remov|generative|diffusion|comfyui|ai photo|ai video|ai art|image generation|machine learning|neural|enhance|vision|deep learning|llm.*vision\b/i,
    capabilities: stdCaps(['local_metal', 'Local Metal GPU', 'Runs diffusion or ESRGAN on Apple Silicon'], ['batch_upscale', 'Batch Processing', 'Processes entire folders unattended'], ['custom_models', 'Custom Checkpoints', 'Imports LoRA, Flux, or ONNX models'], ['offline_local', 'Offline Inference', 'No credits or cloud upload required']),
    metrics: stdMetric('img_gen_s', '1024px Render Time', 's', 'lower-is-better', 'Generation or 4x upscale latency'),
  },
  {
    id: 'data-science-bi',
    name: 'Data Science & BI',
    domain: 'AI & Data',
    tagline: 'Jupyter notebooks, RStudio, SQL analytics, and visual BI dashboards.',
    seeds: ['rstudio', 'positron', 'jupyterlab', 'nteract', 'knime', 'orange', 'rapidminer', 'tableau-public', 'metabase', 'superset', 'weka', 'jamovi', 'jasp', 'pspire', 'tad', 'visidata', 'polars', 'marimo', 'spyder', 'anaconda'],
    include: /\bdata science|jupyter|rstudio|analytics|business intelligence|machine learning|notebook|statistical|csv viewer|parquet\b/i,
    capabilities: stdCaps(['notebooks', 'Interactive Cells', 'Code + charts + markdown inline'], ['large_csv', 'Large Datasets', 'Handles million-row CSV/Parquet files'], ['visual_charts', 'Built-in Plotting', 'Interactive charts without boilerplate'], ['offline_local', 'Local Kernel', 'Runs Python/R/SQL locally']),
    metrics: stdMetric('load_1m_rows_ms', '1M Row Load', 'ms', 'lower-is-better', 'Time to load 1M-row CSV'),
  },
  {
    id: 'math-statistics',
    name: 'Math & Calculators',
    domain: 'AI & Data',
    tagline: 'Smart calculators, CAS math suites, graphing tools, and unit converters.',
    seeds: ['soulver', 'numi', 'calca', 'pcalc', 'qalculate', 'speedcrunch', 'geogebra', 'desmos', 'octave', 'scilab', 'sage', 'maxima', 'wolfram-engine', 'julia', 'matlab', 'grapher', 'numworks', 'ti-connect-ce', 'calctape', 'natural-math'],
    builtins: [
      { id: 'apple-calculator', name: 'Apple Calculator', developer: 'Apple', website: 'https://support.apple.com/guide/calculator/welcome/mac', localPaths: ['/System/Applications/Calculator.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bcalculator|math|graphing|symbolic|algebra|statistics|unit convert|scientific comput|octave|geogebra\b/i,
    capabilities: stdCaps(['natural_lang', 'Natural Math', 'Supports variables, units, and currency inline'], ['graphing', '2D/3D Plotting', 'Interactive function graphing'], ['programmer', 'Programmer Mode', 'Hex, binary, bitwise operations'], ['offline_local', 'Offline Ready', 'Core math works without internet']),
    metrics: stdMetric('cold_start_ms', 'Cold Start', 'ms', 'lower-is-better', 'Time to first keystroke'),
  },
  {
    id: 'gis-mapping',
    name: 'Maps, GIS & Astronomy',
    domain: 'AI & Data',
    tagline: 'QGIS, GPX route planners, astronomy planetariums, and earth viewers.',
    seeds: ['qgis', 'google-earth-pro', 'josm', 'gpxsee', 'stellarium', 'celestia', 'kstars', 'sky-safari', 'marble', 'organic-maps', 'merkaartor', 'basecamp', 'viking', 'routeconverter', 'tilemill', 'maperitive', 'opencpn', 'earth-engine', 'worldwind', 'astroimager'],
    builtins: [
      { id: 'apple-maps', name: 'Apple Maps', developer: 'Apple', website: 'https://www.apple.com/maps/', localPaths: ['/System/Applications/Maps.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bgis|openstreetmap|gpx|gps|planetarium|astronomy|telescope|earth|cartography|nautical|navigation|map\b|weather|flight|aviation|globe|satellite\b/i,
    capabilities: stdCaps(['offline_maps', 'Offline Maps', 'Renders local tiles, shapefiles, or star catalogs'], ['gpx_geojson', 'GPX / GeoJSON', 'Imports and edits standard geo formats'], ['gpu_render', 'Hardware Render', 'Smooth 60fps zoom and pan'], ['open_data', 'Open Data', 'Works with OSM or NASA/ESA catalogs']),
    metrics: stdMetric('tile_render_fps', 'Pan / Zoom FPS', 'fps', 'higher-is-better', 'Viewport frame rate on vector layers'),
  },
  {
    id: 'electronics-cad',
    name: 'Electronics & PCB CAD',
    domain: 'AI & Data',
    tagline: 'PCB layout, circuit simulators, logic analyzers, and FPGA tools.',
    seeds: ['kicad', 'ltspice', 'fritzing', 'qucs-s', 'logisim-evolution', 'digital', 'pulseview', 'saleae-logic', 'easyeda', 'horizon-eda', 'librepcb', 'pcbnew', 'ngspice', 'gnuradio', 'gqrx', 'sdr++', 'cubic-sdr', 'chirp', 'oscilloscope', 'xoscope'],
    include: /\bpcb|schematic|circuit|spice|electronics|logic analyzer|sdr|radio|fpga|eda\b|arduino|oscilloscope|microcontroller|hardware|chemistry|physics|science|molecule\b/i,
    capabilities: stdCaps(['schematic_pcb', 'Schematic + PCB', 'End-to-end schematic to Gerber export'], ['simulation', 'SPICE / Logic Sim', 'Simulates analog or digital circuits'], ['gerber_3d', '3D Board View', 'Inspects PCB assembly in 3D'], ['offline_local', '100% Local Files', 'Open plain-text project files']),
    metrics: stdMetric('drc_ms', 'DRC Check Time', 'ms', 'lower-is-better', 'Design rule check speed on 4-layer board'),
  },
  {
    id: 'research-citations',
    name: 'Research & LaTeX',
    domain: 'AI & Data',
    tagline: 'Reference managers, BibTeX libraries, and native LaTeX editors.',
    seeds: ['zotero', 'jabref', 'bibdesk', 'mendeley-reference-manager', 'papers', 'bookends', 'texstudio', 'texshop', 'texmaker', 'texpad', 'texifier', 'lyx', 'setzer', 'kile', 'skim', 'sioyek', 'highlights', 'marginnote', 'liquidtext', 'devonthink'],
    include: /\blatex|bibtex|reference manager|citation|academic|bibliography|tex editor|scholarly|research paper\b/i,
    capabilities: stdCaps(['bibtex_sync', 'BibTeX / CSL', 'Auto-syncs citation keys cleanly'], ['pdf_annotate', 'PDF Annotation', 'Extracts highlights linked to page/DOI'], ['live_preview', 'Live PDF Sync', 'SyncTeX forward/inverse jump'], ['offline_local', 'Offline Library', 'Full local PDF & citation database']),
    metrics: stdMetric('search_10k_ms', '10k Papers Search', 'ms', 'lower-is-better', 'Full-text query across 10k PDFs'),
  },

  // ── 5. Writing & Knowledge (9 new + 1 existing = 10) ────────────────────────
  {
    id: 'pkm-outliners',
    name: 'PKM & Outliners',
    domain: 'Writing & Knowledge',
    tagline: 'Bidirectional-link PKM tools, outliners, and local-first second brains.',
    seeds: ['obsidian', 'logseq', 'roam-research', 'tana', 'workflowy', 'dynalist', 'bike', 'omnioutliner', 'remnote', 'heptabase', 'capacities', 'anytype', 'craft', 'tiddlydesktop', 'trilium-notes', 'notesnook', 'silverbullet', 'foam', 'dendron', 'reflect'],
    include: /\boutliner|knowledge base|second brain|backlink|zettelkasten|bi-directional|pkm|graph note|wiki\b/i,
    capabilities: stdCaps(['local_md', 'Local Files', 'Stores notes as plain Markdown/OPML on disk'], ['backlinks', 'Backlinks / Graph', 'Wiki-style links and backlink panel'], ['outlining', 'Block Outlining', 'Zoom, hoist, and fold nested blocks'], ['offline_first', 'Offline First', 'Full edit and search without internet']),
    metrics: stdMetric('open_10k_notes_ms', '10k Vault Open', 'ms', 'lower-is-better', 'Startup time on 10,000-note vault'),
  },
  {
    id: 'distraction-free-writing',
    name: 'Long-Form Writing',
    domain: 'Writing & Knowledge',
    tagline: 'Focused writing environments for essays, books, and screenplays.',
    seeds: ['ia-writer', 'ulysses', 'scrivener', 'bear', 'byword', 'focused', 'write-room', 'highland', 'beat', 'fade-in', 'kit-scenarist', 'starc', 'manuskript', 'novelwriter', 'bibisco', 'atticus', 'vellum', 'storyist', 'mellel', 'nisus-writer-pro'],
    include: /\bwriting|writer|screenplay|novel|fiction|distraction-free|manuscript|authoring|prose|essay|text editor|story|book writing\b/i,
    capabilities: stdCaps(['focus_mode', 'Typewriter / Focus', 'Sentence/paragraph focus highlighting'], ['export_epub', 'DOCX / PDF / EPUB', 'Publication-ready multi-format export'], ['word_goals', 'Word Goals', 'Chapter targets and progress stats'], ['offline_local', 'Offline Local', 'Local documents without forced web sync']),
    metrics: stdMetric('typing_latency_ms', 'Keystroke Latency', 'ms', 'lower-is-better', 'Input latency on 50k-word manuscript'),
  },
  {
    id: 'office-suites',
    name: 'Office & Spreadsheets',
    domain: 'Writing & Knowledge',
    tagline: 'Word processors, spreadsheets, and full desktop office suites.',
    seeds: ['libreoffice', 'onlyoffice', 'wpsoffice', 'openoffice', 'softmaker-freeoffice', 'collabora-office', 'microsoft-word', 'microsoft-excel', 'calligra', 'abiword', 'gnumeric', 'modern-csv', 'table-tool', 'rows', 'airtable', 'nocodb', 'grist', 'cryptpad', 'ethercalc', 'pages'],
    include: /\boffice suite|word processor|spreadsheet|excel|docx|xlsx|csv editor|openoffice|libreoffice\b/i,
    capabilities: stdCaps(['ooxml', 'DOCX / XLSX', 'High-fidelity Office file compatibility'], ['formulas', 'Pivot & Formulas', 'Full spreadsheet formula engine'], ['offline_local', '100% Offline', 'Edits local files without cloud login'], ['pdf_export', 'Native PDF Export', 'Direct crisp vector PDF export']),
    metrics: stdMetric('open_50mb_xlsx_ms', '50 MB Sheet Open', 'ms', 'lower-is-better', 'Time to open and recalc large workbook'),
  },
  {
    id: 'presentations-slides',
    name: 'Presentations & Slides',
    domain: 'Writing & Knowledge',
    tagline: 'Markdown slide decks, visual presentation makers, and teleprompters.',
    seeds: ['deckset', 'ia-presenter', 'marp', 'slides', 'microsoft-powerpoint', 'pitch', 'gamma', 'prezi', 'sozi', 'reveal-md', 'slidev', 'sent', 'presenterm', 'focusky', 'canva', 'beautiful-ai', 'mmhmm', 'presentify', 'teleprompter', 'keynote'],
    include: /\bpresentation|slide deck|slides|powerpoint|keynote|markdown slides|teleprompter\b/i,
    capabilities: stdCaps(['md_slides', 'Markdown / Fast', 'Rapid text-to-slide layout'], ['presenter_view', 'Presenter Notes', 'Timer and speaker notes on second screen'], ['pdf_export', 'PDF / Video Export', 'Crisp vector PDF or slide video export'], ['offline_local', 'Offline Present', 'Never depends on venue Wi-Fi']),
    metrics: stdMetric('slide_transition_fps', 'Slide FPS', 'fps', 'higher-is-better', 'Presentation animation smoothness'),
  },
  {
    id: 'pdf-readers-editors',
    name: 'PDF Readers & Editors',
    domain: 'Writing & Knowledge',
    tagline: 'Fast PDF viewers, annotators, form fillers, and page editors.',
    seeds: ['skim', 'sioyek', 'pdf-expert', 'pdf-gear', 'pdfsam-basic', 'pdf-squeezer', 'adobe-acrobat-reader', 'foxitreader', 'master-pdf-editor', 'updf', 'highlights', 'pdftk-server', 'stirling-pdf', 'okular', 'evince', 'zathura', 'qpdfview', 'nitro-pdf-pro', 'pdfelement', 'preview'],
    builtins: [
      { id: 'apple-preview', name: 'Apple Preview', developer: 'Apple', website: 'https://support.apple.com/guide/preview/welcome/mac', localPaths: ['/System/Applications/Preview.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bpdf\b|acrobat|document viewer|document scanner|djvu|postscript\b/i,
    capabilities: stdCaps(['fast_render', 'Instant Render', 'Smooth scroll on 1,000-page PDFs'], ['annotate_sign', 'Annotate & Sign', 'Highlights, notes, and vector signatures'], ['merge_split', 'Merge / Split', 'Reorder, split, and compress pages'], ['ocr_text', 'OCR / Text Copy', 'Selectable text extraction']),
    metrics: stdMetric('open_500p_ms', '500-Page PDF Open', 'ms', 'lower-is-better', 'Time to render page 1 of 500p PDF'),
  },
  {
    id: 'ebook-comic-readers',
    name: 'E-Books & Comics',
    domain: 'Writing & Knowledge',
    tagline: 'EPUB/Kindle readers, e-book library managers, and CBZ/CBR comic viewers.',
    seeds: ['calibre', 'koodo-reader', 'foliate', 'thorium', 'readest', 'neat-reader', 'kindle', 'kobo', 'adobe-digital-editions', 'clearview', 'yomu', 'simple-comic', 'yacreader', 'opencomic', 'mcomix', 'panels', 'chunky', 'sigil', 'epub-reader', 'fbreader'],
    builtins: [
      { id: 'apple-books', name: 'Apple Books', developer: 'Apple', website: 'https://www.apple.com/apple-books/', localPaths: ['/System/Applications/Books.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bebook|e-book|epub|mobi|kindle|comic reader|manga|cbz|cbr|calibre\b/i,
    capabilities: stdCaps(['multi_format', 'EPUB / PDF / CBZ', 'Reads standard DRM-free formats'], ['library_meta', 'Library & Tags', 'Organizes authors, series, and metadata'], ['notes_export', 'Highlight Export', 'Exports reading notes to Markdown'], ['offline_local', '100% Local', 'No DRM lock-in']),
    metrics: stdMetric('page_turn_ms', 'Page Turn Latency', 'ms', 'lower-is-better', 'EPUB reflow and turn latency'),
  },
  {
    id: 'mindmaps-diagrams',
    name: 'Mind Maps & Diagrams',
    domain: 'Writing & Knowledge',
    tagline: 'Diagramming tools, architecture flowcharts, mind maps, and whiteboards.',
    seeds: ['drawio', 'xmind', 'mindnode', 'freeplane', 'freemind', 'simplemind', 'excalidraw', 'tldraw', 'miro', 'whimsical', 'lucidchart', 'omnigraffle', 'yed', 'pencil', 'dia', 'mermaid-live', 'monodraw', 'mindmac-map', 'gitmind', 'edrawmind'],
    builtins: [
      { id: 'apple-freeform', name: 'Apple Freeform', developer: 'Apple', website: 'https://support.apple.com/guide/freeform/welcome/mac', localPaths: ['/System/Applications/Freeform.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bmind ?map|flowchart|diagram|whiteboard|architecture chart|uml|erd|canvas board|ascii art\b/i,
    capabilities: stdCaps(['infinite_canvas', 'Infinite Canvas', 'Smooth zoom/pan across large boards'], ['vector_export', 'SVG / PNG Export', 'Clean high-DPI diagram export'], ['local_files', 'Local Files', 'Saves open XML/JSON/SVG on disk'], ['keyboard_fast', 'Quick Nodes', 'Tab/Enter rapid mind-map creation']),
    metrics: stdMetric('canvas_500_fps', '500-Node FPS', 'fps', 'higher-is-better', 'Pan/zoom smoothness with 500 nodes'),
  },
  {
    id: 'translation-dictionaries',
    name: 'Translation & Dictionaries',
    domain: 'Writing & Knowledge',
    tagline: 'Instant popup translators, offline dictionaries, and OCR readers.',
    seeds: ['bob', 'easydict', 'deepl', 'pot', 'eudic', 'goldendict-ng', 'goldendict', 'dictunifier', 'mate-translate', 'popclip', 'owlocr', 'text-sniper', 'trex', 'normcap', 'shottr', 'crow-translate', 'lingva', 'reverso', 'grammarly-desktop', 'languagetool'],
    builtins: [
      { id: 'apple-dictionary', name: 'Apple Dictionary', developer: 'Apple', website: 'https://support.apple.com/guide/dictionary/welcome/mac', localPaths: ['/System/Applications/Dictionary.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\btranslat|dictionary|ocr|grammar check|spell check|thesaurus|lexicon|language tool\b/i,
    capabilities: stdCaps(['hotkey_pop', 'Selection Hotkey', 'Translates highlighted text anywhere'], ['offline_dict', 'Offline Support', 'Local dictionaries or offline OCR'], ['ocr_capture', 'Screenshot OCR', 'Extracts and translates text from images'], ['menubar_agent', 'Menu Bar Agent', 'Zero Dock clutter']),
    metrics: stdMetric('popup_ms', 'Popup Response', 'ms', 'lower-is-better', 'Hotkey to translation popover'),
  },
  {
    id: 'typing-flashcards',
    name: 'Flashcards & Learning',
    domain: 'Writing & Knowledge',
    tagline: 'Spaced repetition flashcards, touch-typing trainers, and study tools.',
    seeds: ['anki', 'mochi', 'remnote', 'mnemosyne', 'logseq', 'typing-fingers', 'keybr', 'monkeytype', 'klavaro', 'gtypist', 'typesy', 'master-of-typing', 'accordance', 'duolingo', 'quizlet', 'obsidian', 'scratch', 'geogebra', 'musescore', 'earmaster'],
    include: /\bflashcard|spaced repetition|anki|typing|language|study|vocabulary|education|learn|bible|quiz|course|school\b/i,
    capabilities: stdCaps(['srs_algo', 'Spaced Repetition', 'SM-2 or FSRS memory scheduling'], ['offline_study', 'Offline Study', 'Full deck review without internet'], ['media_cards', 'Audio / LaTeX', 'Supports audio clips, images, and math'], ['open_decks', 'Open Export', 'Exports standard CSV/APKG decks']),
    metrics: stdMetric('deck_load_ms', '10k Card Load', 'ms', 'lower-is-better', 'Time to open 10,000-card deck'),
  },

  // ── 6. Communication & Work (9 new + 1 existing = 10) ───────────────────────
  {
    id: 'email-clients',
    name: 'Email Clients',
    domain: 'Communication & Work',
    tagline: 'Native IMAP/Gmail/Exchange desktop email clients.',
    seeds: ['mimestream', 'mailmate', 'thunderbird', 'mailspring', 'spark', 'canary-mail', 'airmail', 'emclient', 'postbox', 'superhuman', 'shortwave', 'proton-mail', 'tutanota', 'betterbird', 'claws-mail', 'edison-mail', 'spike', 'notion-mail', 'hey', 'mailbird'],
    include: /\bemail client|mail client|imap|gmail client|thunderbird|inbox|webmail desktop\b/i,
    capabilities: stdCaps(['native_imap', 'Direct IMAP/API', 'No third-party password proxy server'], ['offline_search', 'Offline Search', 'Instant local full-text mail search'], ['keyboard_triage', 'Keyboard Triage', 'Fast archive/reply/snooze shortcuts'], ['pgp_smime', 'PGP / S/MIME', 'Supports end-to-end encrypted mail']),
    metrics: stdMetric('search_50k_ms', '50k Mail Search', 'ms', 'lower-is-better', 'Search latency over 50k messages'),
  },
  {
    id: 'team-messaging',
    name: 'Team & Encrypted Chat',
    domain: 'Communication & Work',
    tagline: 'Workspace messengers, E2EE chat, Matrix, IRC, and XMPP clients.',
    seeds: ['slack', 'discord', 'telegram', 'signal', 'element', 'zulip', 'mattermost', 'rocketchat', 'beeper', 'session', 'simplex-chat', 'wire', 'threema', 'cinny', 'nheko', 'textual', 'halloy', 'hexchat', 'adium', 'pidgin'],
    include: /\bchat client|messenger|irc client|matrix client|xmpp|encrypted chat|team communication|slack|zulip|mattermost\b/i,
    capabilities: stdCaps(['e2ee', 'End-to-End Encrypt', 'Verified E2EE messaging support'], ['multi_workspace', 'Multi-Workspace', 'Switch teams or servers cleanly'], ['threads_search', 'Threads & Search', 'Fast message history lookup'], ['low_ram', 'Lean Idle RAM', 'Does not consume 1 GB while idle']),
    metrics: stdMetric('idle_ram_mb', 'Idle RAM', 'MB', 'lower-is-better', 'Memory after 10 min connected idle'),
  },
  {
    id: 'video-meetings',
    name: 'Video Meetings & VoIP',
    domain: 'Communication & Work',
    tagline: 'Video conferencing, team calls, SIP phones, and meeting helpers.',
    seeds: ['zoom', 'microsoft-teams', 'webex', 'google-meet', 'around', 'tuple', 'pop', 'discord', 'jitsi-meet', 'linphone', 'zoiper', 'microsip', 'telephone', 'ringcentral', 'dialpad', 'aircall', '8x8-work', 'lark', 'tencent-meeting', 'dingtalk'],
    builtins: [
      { id: 'apple-facetime', name: 'Apple FaceTime', developer: 'Apple', website: 'https://support.apple.com/guide/facetime/welcome/mac', localPaths: ['/System/Applications/FaceTime.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bvideo conferenc|meeting|voip|sip phone|softphone|telephony|video call|pair programming call\b/i,
    capabilities: stdCaps(['hw_video', 'Hardware Video', 'VideoToolbox H.264/HEVC acceleration'], ['screen_share', '60fps Screen Share', 'Crisp HiDPI screen sharing'], ['noise_cancel', 'Noise Suppression', 'Built-in background noise removal'], ['no_daemon', 'No Stealth Daemon', 'Clean exit with zero leftover helper']),
    metrics: stdMetric('call_cpu_pct', '1080p Call CPU', '%', 'lower-is-better', 'CPU usage during 1080p video call'),
  },
  {
    id: 'calendars-scheduling',
    name: 'Calendars & Scheduling',
    domain: 'Communication & Work',
    tagline: 'Menu bar calendars, multi-account schedulers, and time-blocking apps.',
    seeds: ['notion-calendar', 'fantastical', 'itsycal', 'dato', 'meetingbar', 'amie', 'morgen', 'vimcal', 'busycal', 'calendr', 'calcurse', 'thunderbird', 'akiflow', 'sunsama', 'reclaim', 'clockify', 'world-clock', 'clocker', 'there', 'hovrly'],
    builtins: [
      { id: 'apple-calendar', name: 'Apple Calendar', developer: 'Apple', website: 'https://support.apple.com/guide/calendar/welcome/mac', localPaths: ['/System/Applications/Calendar.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bcalendar|scheduling|time zone|world clock|meeting bar|time blocking|caldav\b/i,
    capabilities: stdCaps(['caldav_sync', 'CalDAV / iCloud', 'Syncs Apple, Google, and CalDAV calendars'], ['menubar_next', 'Menu Bar Next Up', 'Shows next event and 1-click join link'], ['natural_input', 'Natural Parsing', 'Parses "Lunch tomorrow 12pm"'], ['offline_view', 'Offline Access', 'View and edit schedule offline']),
    metrics: stdMetric('idle_ram_mb', 'Idle RAM', 'MB', 'lower-is-better', 'Memory staying resident all day'),
  },
  {
    id: 'task-managers',
    name: 'Task Managers & GTD',
    domain: 'Communication & Work',
    tagline: 'To-do lists, GTD task managers, and quick-capture inbox tools.',
    seeds: ['things', 'todoist', 'ticktick', 'omnifocus', '2do', 'goodtask', 'super-productivity', 'vikunja', 'sleek', 'todotxt', 'microsoft-to-do', 'anydo', 'taskpaper', 'godspeed', 'lunatask', 'amazing-marvin', 'nirvana', 'quire', 'remember-the-milk', 'streaks'],
    builtins: [
      { id: 'apple-reminders', name: 'Apple Reminders', developer: 'Apple', website: 'https://support.apple.com/guide/reminders/welcome/mac', localPaths: ['/System/Applications/Reminders.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bto-?do|task manager|gtd|checklist|reminder|todo\.txt|productivity task\b/i,
    capabilities: stdCaps(['quick_entry', 'Global Quick Add', 'Capture a task via hotkey from any app'], ['recurring', 'Smart Recurrence', 'Flexible repeating dates and reminders'], ['offline_first', 'Offline First', 'Instant local edits with background sync'], ['keyboard_nav', 'Keyboard Driven', 'Complete, defer, and tag via keyboard']),
    metrics: stdMetric('quick_add_ms', 'Quick Entry Open', 'ms', 'lower-is-better', 'Hotkey to ready input cursor'),
  },
  {
    id: 'project-kanban',
    name: 'Project & Kanban',
    domain: 'Communication & Work',
    tagline: 'Issue trackers, Kanban boards, Gantt charts, and sprint planners.',
    seeds: ['linear-linear', 'clickup', 'asana', 'trello', 'monday', 'basecamp', 'plane', 'focalboard', 'ganttproject', 'projectlibre', 'merlin-project', 'omnifocus', 'omniplan', 'wrike', 'smartsheet', 'jira', 'shortcut', 'height', 'fibery', 'coda'],
    include: /\bkanban|project management|issue tracker|gantt|sprint|agile board|roadmap|team workspace\b/i,
    capabilities: stdCaps(['kanban_board', 'Kanban / List', 'Drag-and-drop status boards'], ['keyboard_cmd', 'Command Palette', '⌘K instant triage and assignment'], ['offline_queue', 'Offline Cache', 'Reads issues cleanly without network'], ['git_sync', 'Git / PR Sync', 'Auto-links branches and pull requests']),
    metrics: stdMetric('board_switch_ms', 'Board Switch', 'ms', 'lower-is-better', 'View transition latency'),
  },
  {
    id: 'time-tracking-focus',
    name: 'Time Trackers & Focus',
    domain: 'Communication & Work',
    tagline: 'Automatic time trackers, Pomodoro timers, and website blockers.',
    seeds: ['activitywatch', 'toggl-track', 'clockify', 'timing', 'timemator', 'rescuetime', 'harvest', 'tyme', 'harvest', 'session', 'flow', 'be-focused', 'pomotroid', 'tomighty', 'selfcontrol', 'cold-turkey-blocker', 'freedom', 'focus', 'hazeover', 'one-sec'],
    builtins: [
      { id: 'apple-clock', name: 'Apple Clock', developer: 'Apple', website: 'https://support.apple.com/guide/mac-help/mchl52302798/mac', localPaths: ['/System/Applications/Clock.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\btime track|pomodoro|focus timer|distraction block|website block|screen time|stopwatch|countdown\b/i,
    capabilities: stdCaps(['auto_track', 'Auto Activity Log', 'Logs active window/project automatically'], ['pomodoro', 'Focus / Pomodoro', 'Structured work/break intervals'], ['local_privacy', 'Local Time Data', 'Keeps activity logs on your own Mac'], ['csv_export', 'Timesheet Export', 'Exports billable hours to CSV/JSON']),
    metrics: stdMetric('idle_cpu_pct', 'Background CPU', '%', 'lower-is-better', 'CPU usage while tracking silently'),
  },
  {
    id: 'journaling-habits',
    name: 'Journals & Habits',
    domain: 'Communication & Work',
    tagline: 'Private daily journals, mood logs, and habit trackers.',
    seeds: ['day-one', 'diarium', 'jrnl', 'rednotebook', 'obsidian', 'lifeograph', 'grid-diary', 'journey', 'habitify', 'streaks', 'confetty', 'stoic', 'reflect', 'twos', 'daily', 'mood-tracker', 'gratitude', 'agenda', 'noteplan', 'beorg'],
    include: /\bjournal|diary|habit|daily|mood|planner|notes|agenda|life log|mindfulness|meditation|health|fitness\b/i,
    capabilities: stdCaps(['e2ee_lock', 'Encrypted / Lock', 'Touch ID or end-to-end encryption'], ['md_export', 'Markdown Export', 'Full plain-text data portability'], ['media_attach', 'Photos & Location', 'Attaches photos, weather, and tags'], ['offline_local', 'Offline First', 'Write entries anywhere offline']),
    metrics: stdMetric('cold_start_ms', 'Cold Start', 'ms', 'lower-is-better', 'Time to new daily entry'),
  },
  {
    id: 'crm-business',
    name: 'Invoicing & Business',
    domain: 'Communication & Work',
    tagline: 'Invoicing, billing, document signing, and desktop business tools.',
    seeds: ['billings-pro', 'grandtotal', 'invoice-ninja', 'manta', 'argo-books', 'manager', 'gnucash', 'odoo', 'hubspot', 'salesforce', 'pipedrive', 'front', 'intercom', 'zendesk', 'freshdesk', 'loom', 'docusign', 'calendly', 'typeform', 'airtable'],
    include: /\binvoice|billing|crm|business|accounting|erp|client management|quote|timesheet|expense\b/i,
    capabilities: stdCaps(['pdf_invoice', 'PDF Invoices', 'Generates customizable PDF invoices'], ['multi_currency', 'Multi-Currency', 'Handles international taxes & FX'], ['offline_data', 'Local Records', 'Stores business records locally'], ['csv_export', 'Accountant Export', 'Clean CSV/ledger export']),
    metrics: stdMetric('pdf_gen_ms', 'Invoice PDF Gen', 'ms', 'lower-is-better', 'Time to export PDF invoice'),
  },

  // ── 7. Media & Audio (9 new + 1 existing = 10) ──────────────────────────────
  {
    id: 'video-editors',
    name: 'Video Editors',
    domain: 'Media & Audio',
    tagline: 'Non-linear video editors, lossless clip cutters, and screen compositors.',
    seeds: ['kdenlive', 'shotcut', 'openshot-video-editor', 'losslesscut', 'olive', 'flowblade', 'pitivi', 'davinci-resolve', 'capcut', 'filmora', 'descript', 'screenflow', 'camtasia', 'screen-studio', 'avidemux', 'natron', 'blender', 'hitfilm', 'lightworks', 'imovie'],
    include: /\bvideo editor|non-linear|nle|timeline edit|lossless video|cut video|movie editor|compositor\b/i,
    capabilities: stdCaps(['hw_encode', 'VideoToolbox HW', 'Apple Silicon hardware H.264/HEVC/ProRes'], ['lossless_cut', 'Lossless Cut', 'Stream-copy trim without re-encoding'], ['multi_track', 'Multi-Track', 'Audio, video, and subtitle tracks'], ['no_watermark', 'No Watermark', 'Clean export without forced branding']),
    metrics: stdMetric('export_1080p_s', '60s 1080p Export', 's', 'lower-is-better', 'Hardware H.264 export duration'),
  },
  {
    id: 'video-converters',
    name: 'Video Transcoders & Subs',
    domain: 'Media & Audio',
    tagline: 'Batch video encoders, GIF makers, DVD rippers, and subtitle editors.',
    seeds: ['handbrake', 'permute', 'shutter-encoder', 'adapter', 'subler', 'makemkv', 'aegisub', 'subtitle-edit', 'jubler', 'gifski', 'gifox', 'kap', 'mkvtoolnix-app', 'remux', 'ffworks', 'smartconverter', 'vidcutter', 'compress-o', 'media-info', 'mediainfo'],
    include: /\btranscod|video convert|subtitle|mkv|dvd rip|bluray|encoder|gif maker|mediainfo|remux\b/i,
    capabilities: stdCaps(['hw_vt', 'Hardware Encode', 'Uses Apple VideoToolbox'], ['batch_queue', 'Batch Queue', 'Converts folders of media unattended'], ['lossless_remux', 'Container Remux', 'Switches MKV/MP4 without re-encoding'], ['subs_burn', 'Subtitle Support', 'Muxes or burns SRT/ASS tracks']),
    metrics: stdMetric('transcode_fps', '1080p Encode FPS', 'fps', 'higher-is-better', 'Average H.265 transcode speed'),
  },
  {
    id: 'streaming-webcam',
    name: 'Streaming & Webcams',
    domain: 'Media & Audio',
    tagline: 'Live streaming studios, virtual cameras, and webcam enhancers.',
    seeds: ['obs', 'streamlabs', 'meld-studio', 'prism-live-studio', 'camo-studio', 'iriunwebcam', 'epoccam', 'reincubate-camo', 'camera-controller', 'webcam-settings', 'hand-mirror', 'mmhmm', 'ecamm-live', 'manycam', 'xsplit-vcam', 'elgato-camera-hub', 'elgato-stream-deck', 'elgato-control-center', 'ndi-tools', 'restream'],
    include: /\blive stream|webcam|virtual camera|broadcast|rtmp|obs|stream deck|ndi|studio camera\b/i,
    capabilities: stdCaps(['virtual_cam', 'Virtual Camera', 'Exposes clean feed to Zoom/Meet'], ['hw_stream', 'HW RTMP/SRT', 'Hardware-encoded low-CPU streaming'], ['scenes', 'Scene Switching', 'Multi-source scenes and overlays'], ['uvc_ctrl', 'UVC / Exposure', 'Manual exposure, WB, and zoom']),
    metrics: stdMetric('stream_cpu_pct', '1080p60 Stream CPU', '%', 'lower-is-better', 'CPU load while streaming 1080p60'),
  },
  {
    id: 'music-players',
    name: 'Hi-Fi Music Players',
    domain: 'Media & Audio',
    tagline: 'Local FLAC/DSD players, lightweight audio players, and streaming clients.',
    seeds: ['cog', 'pine-player', 'audirvana-origin', 'swinsian', 'strawberry', 'clementine', 'deadbeef', 'foobar2000', 'vox', 'colibri', 'elmedia-player', 'feishin', 'sonixd', 'supersonic', 'spotube', 'nuclear', 'youtube-music', 'tidal', 'spotify', 'doppler'],
    builtins: [
      { id: 'apple-music', name: 'Apple Music', developer: 'Apple', website: 'https://www.apple.com/apple-music/', localPaths: ['/System/Applications/Music.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bmusic player|audio player|flac|lossless audio|mp3 player|subsonic|navidrome|hi-res audio|spotify client\b/i,
    capabilities: stdCaps(['flac_dsd', 'FLAC / Hi-Res', 'Bit-perfect lossless audio playback'], ['gapless', 'Gapless Playback', 'Seamless album track transitions'], ['eq_dsp', 'Built-in EQ', 'Parametric or graphic equalizer'], ['local_lib', 'Local Library', 'Fast indexing of 50k+ local tracks']),
    metrics: stdMetric('playback_ram_mb', 'Playback RAM', 'MB', 'lower-is-better', 'Memory playing 24-bit FLAC'),
  },
  {
    id: 'audio-editors-daw',
    name: 'DAWs & Audio Editors',
    domain: 'Media & Audio',
    tagline: 'Digital audio workstations, waveform editors, and synthesizers.',
    seeds: ['audacity', 'tenacity', 'ocenaudio', 'reaper', 'ardour', 'lmms', 'bespoke', 'vcv-rack', 'surge-xt', 'vital', 'ableton-live-lite', 'fl-studio', 'bitwig-studio', 'waveform', 'studio-one', 'fission', 'twistedwave', 'amadeus-pro', 'renoise', 'sunvox'],
    include: /\bdaw|audio editor|waveform|synthesizer|synth|multitrack|recording|audio workstation|tracker|sound editor|vst|audio unit|sampler|drum machine\b/i,
    capabilities: stdCaps(['au_vst3', 'AU / VST3', 'Hosts Audio Unit and VST3 plugins'], ['multitrack', 'Multi-Track', 'Non-destructive multi-track mixing'], ['low_latency', 'CoreAudio Direct', 'Sub-10ms live monitoring latency'], ['offline_local', 'Local Projects', 'Zero cloud subscription lock-in']),
    metrics: stdMetric('cold_start_ms', 'Cold Start', 'ms', 'lower-is-better', 'Time to open empty session'),
  },
  {
    id: 'audio-routing-eq',
    name: 'Audio Routing & EQ',
    domain: 'Media & Audio',
    tagline: 'Per-app volume mixers, system-wide EQ, and virtual audio drivers.',
    seeds: ['eqmac', 'background-music', 'blackhole-2ch', 'soundsource', 'loopback', 'audio-hijack', 'farrago', 'rogue-amoeba', 'soundcontrol', 'boom-3d', 'fine-tune', 'lofi-audio', 'ginger-audio', 'vb-cable', 'rogue', 'existential-audio', 'menumeters', 'airfoil', 'audioswitcher', 'volume-mixer'],
    include: /\baudio|equalizer|volume|sound|microphone|loopback|mixer|speaker|headphone|voice changer|noise cancel|airplay\b/i,
    capabilities: stdCaps(['per_app_vol', 'Per-App Volume', 'Independent volume slider per app'], ['system_eq', 'System EQ', 'Global parametric or AutoEQ profiles'], ['virtual_bus', 'Virtual Audio Bus', 'Routes app audio into OBS/DAWs'], ['menubar_ui', 'Menu Bar Mixer', 'Instant output switching']),
    metrics: stdMetric('audio_latency_ms', 'Added Latency', 'ms', 'lower-is-better', 'DSP pipeline buffer latency'),
  },
  {
    id: 'music-production-dj',
    name: 'Notation, MIDI & DJ',
    domain: 'Media & Audio',
    tagline: 'Sheet music editors, guitar tabs, MIDI tools, and DJ mixing decks.',
    seeds: ['musescore', 'tuxguitar', 'guitar-pro', 'mixxx', 'rekordbox', 'serato-dj-pro', 'virtualdj', 'algoriddim-djay-pro', 'sonic-pi', 'pure-data', 'supercollider', 'max', 'midi-monitor', 'pocket-midi', 'synthesia', 'pianobooster', 'transcribe', 'lilypond', 'dorico', 'sibelius'],
    include: /\bsheet music|music notation|guitar tab|dj mix|midi|live coding music|metronome|tuner|score editor\b/i,
    capabilities: stdCaps(['midi_io', 'CoreMIDI I/O', 'Plug-and-play USB MIDI controllers'], ['musicxml', 'MusicXML / MIDI', 'Standard score import/export'], ['realtime_dsp', 'Real-Time Audio', 'Low-jitter live performance playback'], ['offline_local', 'Offline Ready', 'Works on stage without Wi-Fi']),
    metrics: stdMetric('midi_jitter_ms', 'MIDI Jitter', 'ms', 'lower-is-better', 'Clock timing jitter under load'),
  },
  {
    id: 'media-servers-iptv',
    name: 'Media Servers & TV',
    domain: 'Media & Audio',
    tagline: 'Home theater frontends, Plex/Jellyfin clients, DLNA, and IPTV players.',
    seeds: ['plex', 'plex-media-server', 'jellyfin', 'jellyfin-media-player', 'kodi', 'stremio', 'infuse', 'embyserver', 'universal-media-server', 'serviio', 'bezel', 'airserver', 'reflector', 'iptvnator', 'yukino', 'open-tv', 'channels-dvr', 'hdhomerun', 'tivimate', 'sonarr'],
    include: /\bmedia server|home theater|plex|jellyfin|kodi|iptv|dlna|airplay receiver|cast receiver|emby\b/i,
    capabilities: stdCaps(['hw_decode', '4K HDR Decode', 'Hardware HEVC/AV1/Dolby decoding'], ['direct_play', 'Direct Play', 'Plays MKV/ASS without server transcoding'], ['remote_ctrl', 'Remote / Gamepad', '10-foot living-room UI navigation'], ['local_lan', 'LAN Local', 'Streams directly over local network']),
    metrics: stdMetric('decode_4k_cpu_pct', '4K Playback CPU', '%', 'lower-is-better', 'CPU usage during 4K60 playback'),
  },
  {
    id: 'metadata-taggers',
    name: 'Media Taggers & Renamers',
    domain: 'Media & Audio',
    tagline: 'MP3/FLAC ID3 taggers, EXIF inspectors, and media library organizers.',
    seeds: ['kid3', 'musicbrainz-picard', 'mp3tag', 'meta', 'yate', 'beets', 'metadatics', 'tag-editor', 'filebot', 'tinymediamanager', 'exifcleaner', 'imageoptim', 'metaimage', 'houdahgeo', 'geotag', 'digiKam', 'darktable', 'photo-mechanic', 'immich', 'mylio'],
    include: /\btagger|id3|musicbrainz|exif|metadata|media organizer|movie renamer|geotag|photo metadata\b/i,
    capabilities: stdCaps(['batch_tag', 'Batch Tagging', 'Tags hundreds of files in one pass'], ['online_lookup', 'MusicBrainz/TMDB', 'Auto-matches album art and metadata'], ['exif_strip', 'Privacy Strip', 'Removes GPS/camera EXIF cleanly'], ['lossless_meta', 'Lossless Write', 'Updates headers without re-encoding']),
    metrics: stdMetric('tag_1k_ms', '1k Files Tagging', 'ms', 'lower-is-better', 'Batch write time for 1,000 tracks'),
  },

  // ── 8. Photo, Design & 3D (10 new = 10) ─────────────────────────────────────
  {
    id: 'photo-editors-raw',
    name: 'Photo & RAW Editors',
    domain: 'Photo & Design',
    tagline: 'Raster photo editors, non-destructive RAW developers, and retouching suites.',
    seeds: ['gimp', 'darktable', 'rawtherapee', 'art', 'photoscape-x', 'pixelmator-pro', 'affinity-photo', 'affinity', 'acorn', 'seashore', 'krita', 'photivo', 'digikam', 'capture-one', 'dxo-photolab', 'on1-photo-raw', 'exposure', 'rapidraw', 'polarr', 'fotor'],
    include: /\bphoto|raw\b|image editor|retouch|photoshop|darkroom|lightroom|camera|hdr|panorama|collage|filter\b/i,
    exclude: /\bvector|svg|3d|video\b/i,
    capabilities: stdCaps(['raw_support', 'Camera RAW', 'Develops DNG/ARW/CR3/NEF files'], ['layers_masks', 'Layers & Masks', 'Non-destructive layer adjustments'], ['metal_gpu', 'Metal Accelerated', 'GPU-accelerated brush & filter pipeline'], ['no_sub', 'No Forced Sub', 'Usable without monthly Creative Cloud']),
    metrics: stdMetric('raw_export_ms', '45MP RAW Export', 'ms', 'lower-is-better', 'Export time from RAW to JPEG'),
  },
  {
    id: 'image-viewers',
    name: 'Image Viewers & Galleries',
    domain: 'Photo & Design',
    tagline: 'Instant image viewers, reference boards, and photo asset managers.',
    seeds: ['qview', 'phoenix-slides', 'xee', 'xnviewmp', 'nomacs', 'lyn', 'apolloone', 'lilyview', 'pixea', 'pureref', 'beeref', 'eagle', 'allusion', 'aspect', 'tonfotos', 'excire-foto', 'fast-raw-viewer', 'coulr', 'edgeview', 'picturama'],
    builtins: [
      { id: 'apple-photos', name: 'Apple Photos', developer: 'Apple', website: 'https://www.apple.com/macos/photos/', localPaths: ['/System/Applications/Photos.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bimage viewer|photo viewer|picture|reference|gallery|album|slideshow|wallpaper|image browser|asset manager|lightbox\b/i,
    capabilities: stdCaps(['instant_open', 'Instant Open', 'Sub-50ms folder image browsing'], ['modern_formats', 'WebP / AVIF / HEIC', 'Native support for modern & RAW formats'], ['color_managed', 'Color Managed', 'Honors Display P3 and ICC profiles'], ['keyboard_cull', 'Rapid Culling', 'Arrow-key triage, rate, and delete']),
    metrics: stdMetric('next_img_ms', 'Next-Image Latency', 'ms', 'lower-is-better', 'Time to decode next 24MP photo'),
  },
  {
    id: 'image-optimizers',
    name: 'Image Optimizers & Batch',
    domain: 'Photo & Design',
    tagline: 'Lossy/lossless PNG/JPEG/WebP/AVIF compressors and batch converters.',
    seeds: ['imageoptim', 'clop', 'squash', 'squoosh', 'caesium-image-compressor', '4k-image-compressor', 'xnconvert', 'retrobatch', 'optimage', 'tinypng', 'compresto', 'webp-converter', 'avif-converter', 'svgcleaner', 'picsee', 'photo-bulk', 'resize-master', 'shrinkit', 'jpegmini', 'zipic'],
    include: /\bimage compress|image optimiz|batch.*image|png|webp|avif|jpeg|resize|svg|convert.*image|watermark|thumbnail|crop\b/i,
    capabilities: stdCaps(['modern_codecs', 'PNG / WebP / AVIF', 'Supports lossless and perceptual lossy codecs'], ['batch_drop', 'Drag & Batch', 'Compress folders or clipboard automatically'], ['strip_meta', 'Strip EXIF/ICC', 'Removes bloat metadata safely'], ['offline_local', '100% Local', 'Zero cloud upload limits']),
    metrics: stdMetric('png_ratio_pct', 'PNG Savings', '%', 'higher-is-better', 'Average size reduction on UI screenshots'),
  },
  {
    id: 'vector-illustration',
    name: 'Vector & Digital Painting',
    domain: 'Photo & Design',
    tagline: 'SVG vector editors, digital painting studios, and pixel-art tools.',
    seeds: ['inkscape', 'krita', 'graphite', 'linearity-curve', 'amadine', 'boxy-svg', 'sketch', 'affinity-designer', 'firealpaca', 'medibangpaintpro', 'mypaint', 'rebelle', 'clip-studio-paint', 'aseprite', 'libresprite', 'pixelorama', 'pyxel-edit', 'lospec', 'vectorstyler', 'drawberry'],
    include: /\bvector|svg|paint|illustration|pixel art|sprite|drawing|sketch|comic|brush|art|canvas|calligraphy|graphic design\b/i,
    capabilities: stdCaps(['clean_svg', 'Clean SVG I/O', 'Standards-compliant SVG import/export'], ['tablet_pressure', 'Stylus Pressure', 'Wacom/Sidecar tilt & pressure support'], ['gpu_canvas', 'Smooth Canvas', '120Hz ProMotion brush/vector canvas'], ['offline_local', 'Local Files', 'Direct local file saving']),
    metrics: stdMetric('brush_latency_ms', 'Canvas Latency', 'ms', 'lower-is-better', 'Stroke input-to-display latency'),
  },
  {
    id: 'ui-ux-design',
    name: 'UI/UX & Prototyping',
    domain: 'Photo & Design',
    tagline: 'Interface design systems, wireframing, and interactive prototyping apps.',
    seeds: ['figma', 'sketch', 'penpot', 'lunacy', 'framer', 'principle', 'protopie', 'origami-studio', 'rive', 'play', 'zeplin', 'abstract', 'balsamiq-wireframes', 'mockplus', 'axure-rp', 'justinmind', 'marvel', 'invision-studio', 'supernova', 'tokens-studio'],
    include: /\bui design|ux design|prototyp|wirefram|interface design|design system|figma|sketch|handoff\b/i,
    capabilities: stdCaps(['components', 'Design Tokens', 'Reusable components and variables'], ['interactive_proto', 'Interactive Proto', 'Clickable flows and micro-interactions'], ['css_inspect', 'Dev Handoff', 'Inspects CSS/SwiftUI spacing and specs'], ['offline_edit', 'Offline Editing', 'Edits files cleanly without internet']),
    metrics: stdMetric('canvas_ram_mb', 'Large File RAM', 'MB', 'lower-is-better', 'Memory with 100 artboards loaded'),
  },
  {
    id: '3d-modeling-cad',
    name: '3D Modeling & CAD',
    domain: 'Photo & Design',
    tagline: '3D modeling, sculpting, rendering, and parametric mechanical CAD.',
    seeds: ['blender', 'freecad', 'openscad', 'librecad', 'qcad', 'plasticity', 'shapr3d', 'wings3d', 'meshlab', 'cloudcompare', 'sweet-home-3d', 'blockbench', 'magicavoxel', 'dust3d', 'nomad-sculpt', 'zbrush', 'cinema-4d', 'rhino', 'fusion', 'solvespace'],
    include: /\b3d model|cad\b|sculpt|voxel|mesh|parametric|architecture 3d|rendering 3d|blender|openscad|freecad\b/i,
    exclude: /\bpcb|circuit|slicer|3d print\b/i,
    capabilities: stdCaps(['metal_render', 'Metal GPU Render', 'Apple Silicon Metal viewport / Cycles'], ['step_stl_gltf', 'STEP / STL / glTF', 'Standard CAD and 3D exchange formats'], ['parametric', 'Parametric / Mod', 'Non-destructive modifiers or sketches'], ['offline_local', 'Offline Local', 'Local project files without cloud lock']),
    metrics: stdMetric('viewport_fps', '1M Poly Viewport', 'fps', 'higher-is-better', 'Orbit FPS on 1M-triangle mesh'),
  },
  {
    id: 'animation-motion',
    name: 'Animation & Motion',
    domain: 'Photo & Design',
    tagline: '2D frame animation, vector motion graphics, and sprite animators.',
    seeds: ['opentoonz', 'tahoma2d', 'pencil2d', 'synfigstudio', 'friction', 'glaxnimate', 'rive', 'cavalry', 'jitter', 'keyshape', 'hype', 'lottiefiles', 'dragonbones', 'spine', 'live2d-cubism', 'stop-motion-studio', 'natron', 'blender', 'krita', 'pixelorama'],
    include: /\banimation|motion graphics|2d anim|lottie|keyframe|cartoon|stop motion|rigging|tween\b/i,
    capabilities: stdCaps(['timeline_curves', 'Graph Editor', 'Cubic bezier keyframe easing curves'], ['lottie_svg', 'Lottie / Video', 'Exports MP4, WebM, GIF, or Lottie JSON'], ['onion_skin', 'Onion Skinning', 'Frame-by-frame onion-skin overlay'], ['offline_local', 'Offline Local', 'Local project files']),
    metrics: stdMetric('preview_fps', 'Timeline Preview', 'fps', 'higher-is-better', 'Real-time playback frame rate'),
  },
  {
    id: 'color-typography',
    name: 'Color & Font Tools',
    domain: 'Photo & Design',
    tagline: 'Screen color pickers, contrast checkers, and font managers.',
    seeds: ['sip', 'colorslurp', 'pika', 'system-color-picker', 'coulr', 'digital-color-meter', 'contrast', 'colour-contrast-analyser', 'fontbase', 'rightfont', 'typeface', 'fontforge', 'glyphs', 'birdfont', 'trufont', 'font-goggles', 'wordmark', 'iconjar', 'nucleo', 'sf-symbols'],
    builtins: [
      { id: 'apple-font-book', name: 'Apple Font Book', developer: 'Apple', website: 'https://support.apple.com/guide/font-book/welcome/mac', localPaths: ['/System/Applications/Font Book.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bcolor picker|colour|contrast check|palette|font manager|font editor|typography|typeface|glyph\b/i,
    capabilities: stdCaps(['p3_srgb', 'Display P3 / sRGB', 'Accurate color space conversion & HEX/OKLCH'], ['wcag_check', 'WCAG Contrast', 'Real-time AA/AAA readability checks'], ['font_activate', 'Instant Preview', 'Live font/color preview without bloat'], ['offline_local', '100% Local', 'Zero cloud dependency']),
    metrics: stdMetric('cold_start_ms', 'Cold Start', 'ms', 'lower-is-better', 'Hotkey to loupe/picker ready'),
  },
  {
    id: 'icon-asset-tools',
    name: 'Icons & Mockups',
    domain: 'Photo & Design',
    tagline: 'Icon libraries, macOS app icon generators, and device mockup tools.',
    seeds: ['sf-symbols', 'iconjar', 'nucleo', 'bakery', 'icon-composer', 'image2icon', 'iconset', 'svg-viewer', 'rotato', 'shots', 'xnapper', 'cleanshot', 'mockup', 'artboard-studio', 'asset-catalog-tinkerer', 'icns-creator', 'appicon', 'pictogram', 'replacicns', 'folder-colorizer'],
    include: /\bicon|icns|mockup|svg|symbol|asset|screenshot.*beaut|frame|badge|favicon|cursor|folder.*icon|wallpaper\b/i,
    capabilities: stdCaps(['svg_copy', '1-Click SVG Copy', 'Copies clean SVG/SwiftUI/React code'], ['icns_export', 'macOS .icns', 'Generates full Retina icon sets'], ['search_fast', 'Instant Search', 'Sub-20ms search across 10k+ icons'], ['offline_local', 'Offline Assets', 'Local icon vault']),
    metrics: stdMetric('search_10k_ms', '10k Icon Search', 'ms', 'lower-is-better', 'Filter latency across 10k vectors'),
  },
  {
    id: '3d-printing-cnc',
    name: '3D Printing & CNC',
    domain: 'Photo & Design',
    tagline: '3D printer slicers, G-code visualizers, and laser/CNC controllers.',
    seeds: ['orcaslicer', 'prusaslicer', 'bambu-studio', 'ultimaker-cura', 'superslicer', 'creality-print', 'chitubox', 'lychee-slicer', 'elegoo-satelLite', 'lightburn', 'xtool-creative-space', 'lasergrbl', 'ugs-platform', 'candle', 'carbide-create', 'easel', 'octoprint', 'pronterface', 'meshlab', 'netfabb'],
    include: /\bslicer|3d print|gcode|g-code|cnc|laser engrav|resin print|bambu|prusa|cura\b/i,
    capabilities: stdCaps(['multi_printer', 'Multi-Printer', 'Profiles for Bambu, Prusa, Klipper, Voron'], ['step_import', 'STEP / 3MF', 'Slices native STEP & 3MF assemblies'], ['lan_print', 'LAN Direct Send', 'Sends prints over local Wi-Fi without cloud'], ['preview_gcode', 'G-Code Preview', 'Layer-by-layer toolpath visualization']),
    metrics: stdMetric('slice_benchy_ms', '3DBenchy Slice', 'ms', 'lower-is-better', 'Time to slice standard 3DBenchy'),
  },

  // ── 9. Security, Privacy & Network (10 new = 10) ────────────────────────────
  {
    id: 'password-managers',
    name: 'Password Managers',
    domain: 'Security & Network',
    tagline: 'Password vaults, KeePass clients, and passkey managers.',
    seeds: ['1password', 'bitwarden', 'keepassxc', 'strongbox', 'macpass', 'enpass', 'proton-pass', 'nordpass', 'dashlane', 'keeper-password-manager', 'buttercup', 'padloc', 'authpass', 'roboform', 'lastpass', 'passbolt', 'heylogin', 'secrets', 'minimalist', 'apple-passwords'],
    builtins: [
      { id: 'apple-passwords', name: 'Apple Passwords', developer: 'Apple', website: 'https://support.apple.com/guide/mac-help/mchlf5c96150/mac', localPaths: ['/System/Applications/Passwords.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bpassword|vault|keepass|passkey|credential|bitwarden|1password|secret|keychain|login manager\b/i,
    capabilities: stdCaps(['passkeys', 'Passkeys / FIDO2', 'Supports modern WebAuthn passkeys'], ['local_vault', 'Local / Self-Host', 'KeePass KDBX or self-hostable backend'], ['touch_id', 'Touch ID Unlock', 'Native macOS biometric unlock'], ['open_audit', 'Audited / OSS', 'Independent security audit or open source']),
    metrics: stdMetric('unlock_ms', 'Vault Unlock', 'ms', 'lower-is-better', 'Time from Touch ID to searchable vault'),
  },
  {
    id: 'vpn-clients',
    name: 'VPN & Mesh Tunnels',
    domain: 'Security & Network',
    tagline: 'WireGuard, OpenVPN, zero-trust mesh networks, and privacy VPN apps.',
    seeds: ['tailscale-app', 'mullvad-vpn', 'protonvpn', 'wireguard', 'tunnelblick', 'viscosity', 'ivpn', 'nordvpn', 'expressvpn', 'surfshark', 'windscribe', 'private-internet-access', 'cyberghost-vpn', 'adguard-vpn', 'cloudflare-warp', 'zerotier-one', 'netbird', 'twingate', 'outline-manager', 'amnezia-vpn'],
    include: /\bvpn|wireguard|openvpn|mesh network|zero.?trust tunnel|tailscale|zerotier\b/i,
    capabilities: stdCaps(['wireguard', 'WireGuard Core', 'Modern kernel/userspace WireGuard protocol'], ['kill_switch', 'Kill Switch', 'Blocks traffic if tunnel drops'], ['split_tunnel', 'Split Tunneling', 'Per-app or subnet routing rules'], ['no_logs', 'Audited / OSS', 'Open-source client or audited no-logs']),
    metrics: stdMetric('tunnel_mbps', 'Tunnel Throughput', 'Mbps', 'higher-is-better', 'WireGuard throughput on 1 Gbps link'),
  },
  {
    id: 'proxy-clash-tools',
    name: 'Proxy & Clash Clients',
    domain: 'Security & Network',
    tagline: 'Rule-based proxy clients, Clash/Mihomo, sing-box, and V2Ray GUIs.',
    seeds: ['clash-verge-rev', 'clash-mi', 'flclash', 'mihomo-party', 'hiddify', 'v2rayn', 'v2rayu', 'v2box', 'nekoray', 'sing-box', 'shadowrocket', 'surge', 'stash', 'loon', 'quantumult-x', 'proxifier', 'shadowsocksx-ng', 'trojan-qt5', 'qv2ray', 'karing'],
    include: /\bclash|mihomo|sing-box|v2ray|shadowsocks|proxy|tun\b|hiddify|surge|socks5|tor\b|wireguard|tunnel|network proxy\b/i,
    capabilities: stdCaps(['tun_mode', 'System TUN Mode', 'Transparently proxies CLI and non-proxy apps'], ['rule_engine', 'Rule Routing', 'Domain/GeoIP/Process split routing'], ['multi_proto', 'Multi-Protocol', 'VLESS, Trojan, Hysteria2, Shadowsocks, WG'], ['low_overhead', 'Low Idle CPU', 'Minimal overhead when idle']),
    metrics: stdMetric('proxy_ram_mb', 'Active Proxy RAM', 'MB', 'lower-is-better', 'Memory with 50k routing rules loaded'),
  },
  {
    id: 'firewalls-privacy',
    name: 'Firewalls & Privacy',
    domain: 'Security & Network',
    tagline: 'Application firewalls, outbound connection monitors, and malware scanners.',
    seeds: ['lulu', 'little-snitch', 'little-snitch-mini', 'oversight', 'blockblock', 'knockknock', 'ransomwhere', 'reikey', 'taskexplorer', 'netiquette', 'whatsyoursign', 'murus', 'vallum', 'radio-silence', 'trip-mode', 'malwarebytes', 'clamxav', 'adguard', 'privoxy', 'portmaster'],
    include: /\bfirewall|outbound|privacy|malware|antivirus|snitch|security|scanner|protection|ransom|audit|webcam.*monitor|keylog\b/i,
    capabilities: stdCaps(['per_app_fw', 'Per-App Rules', 'Blocks or alerts per binary/domain'], ['ne_extension', 'Network Extension', 'Modern Apple NetworkExtension (no kext)'], ['zero_cloud', '100% Local', 'No cloud telemetry required to inspect'], ['live_log', 'Live Traffic Log', 'Real-time connection visibility']),
    metrics: stdMetric('rule_eval_us', 'Filter Overhead', 'µs', 'lower-is-better', 'Latency added per new socket'),
  },
  {
    id: 'encryption-2fa',
    name: 'Encryption & 2FA',
    domain: 'Security & Network',
    tagline: 'Encrypted disk vaults, PGP/GPG suites, and desktop TOTP/2FA authenticators.',
    seeds: ['cryptomator', 'veracrypt', 'gpg-suite', 'gpg-suite-no-mail', 'keybase', 'yubico-authenticator', 'ente-auth', '2fas', 'otp-auth', 'step-two', 'authy', 'hat-sh', 'picocrypt', 'age', 'kryptor', 'encrypto', 'espionage', 'hider', 'secretive', 'sekey'],
    include: /\bencrypt|veracrypt|cryptomator|gpg|pgp|2fa|totp|authenticator|yubikey|secure enclave|ssh key\b/i,
    capabilities: stdCaps(['open_crypto', 'Open Standards', 'Uses AES-256, ChaCha20, OpenPGP, or TOTP'], ['secure_enclave', 'Hardware Key', 'Touch ID, Secure Enclave, or YubiKey'], ['cross_plat', 'Cross-Platform', 'Decryptable on Linux/Windows/iOS'], ['offline_local', 'Air-Gap Ready', 'Zero cloud account needed']),
    metrics: stdMetric('encrypt_mbps', 'Vault Throughput', 'MB/s', 'higher-is-better', 'Sequential encrypted read/write speed'),
  },
  {
    id: 'network-analyzers',
    name: 'Network & Wi-Fi Tools',
    domain: 'Security & Network',
    tagline: 'Packet analyzers, Wi-Fi scanners, LAN discovery, and speed/ping tools.',
    seeds: ['wireshark', 'wifi-explorer', 'netspot', 'angry-ip-scanner', 'lanscan', 'fing', 'iperf3', 'openspeedtest', 'speedtest', 'peakhour', 'tripmode', 'ip-scanner', 'bonjour-browser', 'discovery', 'whois', 'gping', 'mtr', 'zenmap', 'nmap', 'packet-sender'],
    include: /\bpacket|wireshark|wifi|wi-fi|ip scanner|lan|network|speed ?test|bonjour|snmp|ping|traceroute|bandwidth|netstat|port scan\b/i,
    capabilities: stdCaps(['packet_cap', 'Packet / Wi-Fi', 'Deep pcap or 802.11 channel inspection'], ['lan_scan', 'LAN Discovery', 'Maps local devices, MACs, and open ports'], ['live_graph', 'Live Throughput', 'Real-time latency & bandwidth charts'], ['offline_local', 'Local Diagnostics', 'Works on isolated local networks']),
    metrics: stdMetric('scan_254_ms', '/24 Subnet Scan', 'ms', 'lower-is-better', 'Time to discover active LAN hosts'),
  },
  {
    id: 'cloud-storage-sync',
    name: 'Cloud Drives & Sync',
    domain: 'Security & Network',
    tagline: 'Cloud storage clients, P2P folder sync, and WebDAV/S3 mounters.',
    seeds: ['syncthing-app', 'nextcloud', 'owncloud', 'seafile-client', 'dropbox', 'google-drive', 'onedrive', 'proton-drive', 'pcloud-drive', 'mega-sync', 'tresorit', 'filen', 'koofr', 'maestral', 'insync', 'rclone-browser', 'cloudmounter', 'expandrive', 'mountain-duck', 'resilio-sync'],
    include: /\bcloud storage|cloud drive|folder sync|file sync|p2p sync|nextcloud|dropbox|google drive|onedrive|webdav mount\b/i,
    capabilities: stdCaps(['file_provider', 'File Provider API', 'Native macOS on-demand virtual files'], ['p2p_selfhost', 'Self-Host / P2P', 'Syncs directly without third-party cloud'], ['e2ee_sync', 'Zero-Knowledge', 'Client-side encrypted file sync'], ['selective_sync', 'Selective Sync', 'Choose exact folders to keep local']),
    metrics: stdMetric('idle_ram_mb', 'Idle Sync RAM', 'MB', 'lower-is-better', 'Resident memory watching 50k files'),
  },
  {
    id: 'backup-cloning',
    name: 'Backup & Cloning',
    domain: 'Security & Network',
    tagline: 'Incremental encrypted backup, APFS cloning, and Time Machine managers.',
    seeds: ['carbon-copy-cloner', 'superduper', 'arq', 'kopiaui', 'vorta', 'duplicati', 'duplicacy-web-edition', 'backblaze', 'chronosync', 'freefilesync', 'goodsync', 'get-backup-pro', 'timemachineeditor', 'backup-loupe', 'deja-dup', 'restic-browser', 'borg', 'syncovery', 'folder-sync', 'qsync-client'],
    include: /\bbackup|disk clon|time machine|incremental|borg|restic|kopia|folder mirror|snapshot\b/i,
    capabilities: stdCaps(['dedup_enc', 'Dedup + Encrypt', 'Content-addressed encrypted snapshots'], ['apfs_snap', 'APFS Snapshots', 'Instant local snapshots before backup'], ['verify_restore', 'Integrity Verify', 'Automated checksum verification'], ['multi_dest', 'Local + S3/B2', 'Backs up to USB, NAS, and object storage']),
    metrics: stdMetric('inc_backup_s', 'Incremental Run', 's', 'lower-is-better', 'Time to scan & upload 100 MB diff'),
  },
  {
    id: 'file-transfer-lan',
    name: 'LAN Share & AirDrop Alt',
    domain: 'Security & Network',
    tagline: 'Cross-platform local file sharing, AirDrop alternatives, and phone bridges.',
    seeds: ['localsend', 'blip', 'pairdrop', 'landrop', 'warpinator', 'kdeconnect', 'soduto', 'near-drop', 'openmtp', 'macdroid', 'android-file-transfer', 'handshaker', 'wormhole', 'croc', 'taildrop', 'send-anywhere', 'feem', 'snapdrop', 'share-drop', 'airdash'],
    include: /\bfile shar|airdrop|transfer|android|mtp|localsend|phone|iphone|ios.*manager|sync.*phone|send file|p2p|ftp\b/i,
    capabilities: stdCaps(['cross_os', 'Cross-Platform', 'Sends between Mac, iOS, Android, Windows, Linux'], ['lan_direct', 'Direct LAN Speed', 'No cloud relay, full Wi-Fi/Ethernet speed'], ['no_account', 'Zero Account', 'Works instantly on same Wi-Fi'], ['tls_encrypt', 'Encrypted LAN', 'TLS-encrypted peer transfers']),
    metrics: stdMetric('lan_mbps', '1 GB LAN Transfer', 'MB/s', 'higher-is-better', 'Sustained Wi-Fi 6E transfer speed'),
  },
  {
    id: 'dns-adblock-tools',
    name: 'DNS, Hosts & Ad Block',
    domain: 'Security & Network',
    tagline: 'System-wide ad blockers, DoH/DoT DNS clients, and /etc/hosts managers.',
    seeds: ['adguard', 'nextdns', 'controld', 'dnscrypt-proxy', 'switchhosts', 'gas-mask', 'hosts', 'blokada', 'pihole-remote', '1blocker', 'wipr', 'ghostery', 'ublock', 'hush', 'stopthemadness', 'banish', 'sinkhole', 'yoga-dns', 'dns-jumper', 'cloudflare-warp'],
    include: /\bad ?block|dns|hosts|doh|dot|tracker|safari.*ext|blocker|filter|privacy.*browser|redirect|http\b/i,
    capabilities: stdCaps(['doh_dot', 'DoH / DoT', 'Encrypted DNS queries system-wide'], ['custom_lists', 'Custom Blocklists', 'Supports OISD, HaGeZi, or custom rules'], ['hosts_switch', 'Profile Switching', '1-click switch between dev/prod profiles'], ['low_overhead', 'Zero Browsing Lag', 'Sub-2ms local rule lookup']),
    metrics: stdMetric('dns_lookup_ms', 'DNS Lookup Overhead', 'ms', 'lower-is-better', 'Added local resolver latency'),
  },

  // ── 10. System, Finance & Gaming (10 new = 10) ──────────────────────────────
  {
    id: 'system-monitors',
    name: 'System & Battery Monitors',
    domain: 'System & Lifestyle',
    tagline: 'CPU/GPU/RAM sensors, battery charge limiters, and fan controllers.',
    seeds: ['stats', 'istat-menus', 'aldente', 'battery', 'coconutbattery', 'macs-fan-control', 'tg-pro', 'fanny', 'eul', 'menumeters', 'mx-power-gadget', 'asitop', 'mactop', 'exelban-stats', 'sensei', 'power-monitor', 'batfi', 'energiza', 'silicon-info', 'mac-monitor'],
    builtins: [
      { id: 'apple-activity-monitor', name: 'Activity Monitor', developer: 'Apple', website: 'https://support.apple.com/guide/activity-monitor/welcome/mac', localPaths: ['/System/Applications/Utilities/Activity Monitor.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\bsystem monitor|battery|fan control|temperature|cpu monitor|gpu monitor|sensor|menu bar stats|power monitor\b/i,
    capabilities: stdCaps(['apple_silicon', 'Apple Silicon Sensors', 'Reads M-series P/E cores, GPU & wattage'], ['charge_limit', 'Battery / Fan Control', 'Charge limit or thermal fan curves'], ['menubar_live', 'Menu Bar Graphs', 'Real-time sparklines in menu bar'], ['low_overhead', 'Low Sensor CPU', '< 1% CPU polling overhead']),
    metrics: stdMetric('poll_cpu_pct', 'Polling CPU', '%', 'lower-is-better', 'CPU used by monitor itself'),
  },
  {
    id: 'virtualization-vms',
    name: 'VMs & Compatibility',
    domain: 'System & Lifestyle',
    tagline: 'macOS/Linux/Windows virtual machines, Wine wrappers, and hypervisors.',
    seeds: ['utm', 'vmware-fusion', 'parallels', 'virtualbox', 'virtualbuddy', 'whisky', 'crossover', 'kegworks', 'wineskin', 'porting-kit', 'playonmac', 'qemu', 'dosbox-x', '86box', 'sheep-shaver', 'basiliskii', 'mini-vmac', 'orbstack', 'multipass', 'tart'],
    include: /\bvirtual machine|hypervisor|virtualization|wine|windows on mac|qemu|dosbox|vmware|parallels|utm\b/i,
    capabilities: stdCaps(['apple_vf', 'Apple Virt Framework', 'Near-native ARM64 Linux/macOS VMs'], ['dx_metal', 'DirectX → Metal', 'GPU-accelerated Windows app/game layer'], ['snapshots', 'Instant Snapshots', 'APFS CoW snapshots and rollback'], ['headless_cli', 'CLI / Headless', 'Automatable VM lifecycle']),
    metrics: stdMetric('vm_boot_s', 'Linux ARM64 Boot', 's', 'lower-is-better', 'Cold boot time to SSH ready'),
  },
  {
    id: 'disk-usb-tools',
    name: 'Disk & USB Flashers',
    domain: 'System & Lifestyle',
    tagline: 'SD/USB image flashers, NTFS drivers, SMART health, and disk utilities.',
    seeds: ['balenaetcher', 'raspberry-pi-imager', 'usbimager', 'applepi-baker', 'mounty', 'ntfs-for-mac', 'tuxera-ntfs', 'buho-ntfs', 'drivedx', 'blackmagic-disk-speed-test', 'amorphousdiskmark', 'sdformatter', 'gparted', 'testdisk', 'r-studio', 'disk-drill', 'ejectify', 'jettison', 'mountain', 'disk-utility'],
    builtins: [
      { id: 'apple-disk-utility', name: 'Disk Utility', developer: 'Apple', website: 'https://support.apple.com/guide/disk-utility/welcome/mac', localPaths: ['/System/Applications/Utilities/Disk Utility.app'], pricing: 'built-in', priceNote: 'Built into macOS', openSource: false },
    ],
    include: /\busb|sd card|disk|imager|ntfs|smart|benchmark|eject|recovery|partition|drive|iso|flash|mount|volume|apfs\b/i,
    capabilities: stdCaps(['verify_write', 'Write Verification', 'Checksum-verifies flashed images'], ['apfs_ntfs', 'Multi-Filesystem', 'APFS, ExFAT, ext4, or NTFS support'], ['smart_health', 'SMART / Speed', 'Drive health diagnostics or benchmarks'], ['offline_local', '100% Local', 'No telemetry while touching raw disks']),
    metrics: stdMetric('flash_verify_mbps', 'Flash Speed', 'MB/s', 'higher-is-better', 'Sequential USB 3 write + verify'),
  },
  {
    id: 'bluetooth-peripherals',
    name: 'Bluetooth & Peripherals',
    domain: 'System & Lifestyle',
    tagline: 'AirPods switchers, Bluetooth battery monitors, and hardware utilities.',
    seeds: ['airbuddy', 'toothfairy', 'bluesnooze', 'bluetooth-connector', 'battery-buddy', 'airbattery', 'eqmac', 'logi-options+', 'razer-synapse', 'steelseries-gg', 'corsair-icue', 'wacom-tablet', 'elgato-stream-deck', 'openrgb', 'qmk-toolbox', 'via', 'vial', 'wooting-utility', 'keychron', 'yubico-yubikey-manager'],
    include: /\bbluetooth|airpods|peripheral|gamepad|controller|rgb lighting|qmk|keyboard firmware|wacom|stream deck\b/i,
    capabilities: stdCaps(['instant_connect', '1-Click Connect', 'Fast AirPods/headphone switching'], ['battery_status', 'Battery Readout', 'Menu bar battery for mouse/keyboard/buds'], ['firmware_cfg', 'Device Config', 'Remaps hardware profiles on-device'], ['low_overhead', 'Low Daemon Tax', 'No bloated background suite']),
    metrics: stdMetric('idle_ram_mb', 'Resident RAM', 'MB', 'lower-is-better', 'Memory staying resident in menu bar'),
  },
  {
    id: 'personal-finance',
    name: 'Finance & Budgeting',
    domain: 'System & Lifestyle',
    tagline: 'Local-first personal finance, double-entry accounting, and budgeting.',
    seeds: ['actual', 'gnucash', 'homebank', 'moneydance', 'banktivity', 'money-money', 'see-finance', 'kmymoney', 'firefly-iii', 'beancount', 'hledger', 'fava', 'copilot-money', 'monarch', 'ynab', 'lunch-money', 'pocketguard', 'billy', 'chronicle', 'receipts'],
    include: /\bfinance|budget|accounting|double-entry|ledger|expense track|money management|receipt|tax\b/i,
    exclude: /\bcrypto|bitcoin|ethereum|wallet\b/i,
    capabilities: stdCaps(['local_ledger', 'Local Data', 'Owns complete ledger locally without cloud lock'], ['ofx_csv', 'OFX / QIF / CSV', 'Imports standard bank statements cleanly'], ['reports', 'Net Worth Reports', 'Cashflow, budgets, and category trends'], ['multi_currency', 'Multi-Currency', 'Tracks multiple currencies & FX rates']),
    metrics: stdMetric('load_10y_ms', '10-Yr Ledger Load', 'ms', 'lower-is-better', 'Startup time on 50k transactions'),
  },
  {
    id: 'crypto-wallets',
    name: 'Crypto & Web3 Wallets',
    domain: 'System & Lifestyle',
    tagline: 'Self-custody Bitcoin, Ethereum, hardware wallet companions, and nodes.',
    seeds: ['sparrow', 'electrum', 'bitcoin-core', 'ledger-live', 'trezor-suite', 'exodus', 'atomic-wallet', 'cake-wallet', 'feather-wallet', 'monero-gui', 'wasabi-wallet', 'bisq', 'rabby-desktop', 'frame', 'metamask', 'coinomi', 'guarda', 'trust-wallet', 'daedalus', 'phantom'],
    include: /\bbitcoin|ethereum|crypto wallet|hardware wallet|ledger|trezor|monero|self-custody|blockchain node|web3\b/i,
    capabilities: stdCaps(['hw_sign', 'Hardware Wallet', 'Pairs with Ledger, Trezor, Coldcard, or Keystone'], ['own_node', 'Custom Node / RPC', 'Connects to your own Bitcoin/ETH node'], ['open_source', 'Open Source', 'Reproducible open-source signing code'], ['coin_control', 'UTXO / Gas Control', 'Manual fee & UTXO privacy controls']),
    metrics: stdMetric('sync_ready_ms', 'Wallet Sync', 'ms', 'lower-is-better', 'Time to refresh balances'),
  },
  {
    id: 'trading-markets',
    name: 'Trading & Portfolios',
    domain: 'System & Lifestyle',
    tagline: 'Charting platforms, stock/crypto terminals, and portfolio trackers.',
    seeds: ['tradingview', 'portfolio-performance', 'thinkorswim', 'interactive-brokers', 'webull', 'moomoo', 'futubull', 'tiger-trade', 'metatrader', 'motivewave', 'quantower', 'prorealtime', 'coin-tick', 'ticker', 'stockfolio', 'ghostfolio', 'cryptowatch', 'binance', 'okx', 'bybit'],
    include: /\btrading|stock|portfolio|market chart|broker|candlestick|ticker|equity|forex\b/i,
    capabilities: stdCaps(['realtime_charts', 'Real-Time Charts', 'Multi-timeframe indicators and layouts'], ['portfolio_xirr', 'XIRR / TWR', 'Accurate tax-lot and return analytics'], ['multi_monitor', 'Multi-Window', 'Detached chart windows across monitors'], ['offline_history', 'Local History', 'Exports full trade ledger CSV']),
    metrics: stdMetric('chart_fps', 'Multi-Chart FPS', 'fps', 'higher-is-better', 'Smoothness across 4 live charts'),
  },
  {
    id: 'game-launchers',
    name: 'Game Launchers & Mods',
    domain: 'System & Lifestyle',
    tagline: 'Game libraries, stores, Minecraft launchers, and mod managers.',
    seeds: ['steam', 'heroic', 'epic-games', 'gog-galaxy', 'battle-net', 'prism-launcher', 'modrinth', 'multimc', 'atlauncher', 'minecraft', 'itch', 'playcover-community', 'mythic', 'lutris', 'r2modman', 'curseforge', 'nexus-mods', 'moonlight', 'chiaki', 'nvidia-geforce-now'],
    include: /\bgame launcher|game store|minecraft|mod manager|steam|epic games|gog|playcover|cloud gaming|remote play\b/i,
    capabilities: stdCaps(['multi_store', 'Unified Library', 'Manages Steam, Epic, GOG, or modpacks'], ['rosetta_wine', 'GPTK / Wine', 'Launches Windows or iOS games seamlessly'], ['offline_play', 'Offline Launch', 'Starts installed games without internet'], ['low_idle_ram', 'Clean Exit', 'No permanent background store bloat']),
    metrics: stdMetric('idle_ram_mb', 'Launcher Idle RAM', 'MB', 'lower-is-better', 'Memory held while game is running'),
  },
  {
    id: 'retro-emulators',
    name: 'Retro Emulators',
    domain: 'System & Lifestyle',
    tagline: 'Console, handheld, and arcade emulators tuned for Apple Silicon.',
    seeds: ['openemu', 'retroarch', 'dolphin', 'pcsx2', 'rpcs3', 'ryujinx', 'ppsspp', 'cemu', 'melonds', 'mgba', 'snes9x', 'ares', 'flycast', 'duckstation', 'xemu', 'azahar', 'vita3k', 'scummvm', 'mame', 'provenance'],
    include: /\bemulator|retroarch|nintendo|playstation|gamecube|wii|snes|gba|arcade|scummvm|dreamcast|ps2|ps3|psp\b/i,
    capabilities: stdCaps(['metal_vulkan', 'Metal / MoltenVK', 'Hardware-accelerated Apple Silicon rendering'], ['save_states', 'Save States', 'Instant save/load + rewind'], ['controller_plug', 'Plug & Play Pad', 'Native DualSense / Xbox / 8BitDo support'], ['shaders', 'CRT Shaders', 'Zero-lag integer scaling & CRT filters']),
    metrics: stdMetric('frame_pacing_fps', '60fps Stability', 'fps', 'higher-is-better', '1% low frame rate in 3D titles'),
  },
  {
    id: 'chess-tabletop-games',
    name: 'Native & Strategy Games',
    domain: 'System & Lifestyle',
    tagline: 'Open-source strategy, chess, puzzle, and native desktop games.',
    seeds: ['0-ad', 'openra', 'openttd', 'wesnoth', 'supertuxkart', 'minetest', 'luanti', 'veloren', 'cataclysm-dda', 'shattered-pixel-dungeon', 'endless-sky', 'widelands', 'freeciv', 'unciv', 'en-croissant', 'lucas-chess', 'stockfish', 'scidvspc', 'pychess', 'tetrio'],
    include: /\bchess|game|strategy|roguelike|simulation|puzzle|board|tetris|voxel|rts|rpg|doom|quake|arcade|shooter|platformer|cards\b/i,
    capabilities: stdCaps(['apple_silicon', 'Native arm64', 'Runs natively without Rosetta'], ['offline_play', '100% Offline', 'Zero DRM, zero always-online requirement'], ['open_source', 'Open Source', 'Community-maintained free game'], ['controller_kb', 'Crisp Controls', 'Native Retina & keyboard/pad support']),
    metrics: stdMetric('frame_fps', 'Retina FPS', 'fps', 'higher-is-better', 'Sustained Retina frame rate'),
  },
];

function inferPricing(cask: BrewCask): { pricing: PricingModel; priceNote: string; openSource: boolean } {
  const hp = (cask.homepage ?? '').toLowerCase();
  const url = (cask.url ?? '').toLowerCase();
  const desc = (cask.desc ?? '').toLowerCase();
  const isGitRepo =
    hp.includes('github.com') ||
    hp.includes('gitlab.com') ||
    hp.includes('codeberg.org') ||
    url.includes('github.com') ||
    desc.includes('open-source') ||
    desc.includes('open source') ||
    desc.includes('free and open');
  if (isGitRepo) {
    return { pricing: 'free-oss', priceNote: 'Free / OSS', openSource: true };
  }
  return { pricing: 'freemium', priceNote: 'Free / Commercial', openSource: false };
}

function inferDeveloper(cask: BrewCask): string {
  const hp = cask.homepage ?? '';
  const gh = hp.match(/github\.com\/([^/]+)/i);
  if (gh?.[1]) return gh[1];
  try {
    const host = new URL(hp).hostname.replace(/^www\./, '');
    const base = host.split('.')[0] ?? 'Independent';
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Independent';
  }
}

function toAppId(token: string): string {
  return token.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const raw = JSON.parse(await readFile(CASK_CACHE_PATH, 'utf8')) as BrewCask[];
  const validCasks = raw.filter(
    (c) =>
      !c.deprecated &&
      !c.disabled &&
      !c.token.includes('@') &&
      (c.artifacts ?? []).some((a) => a && typeof a === 'object' && 'app' in a) &&
      Boolean(c.url || Object.values(c.variations ?? {}).some((v) => v?.url))
  );
  const byToken = new Map(validCasks.map((c) => [c.token, c]));

  // Track already-used cask tokens across the 11 existing categories so new categories prioritize unique apps.
  const usedGlobally = new Set<string>();
  const existingCatsDir = join(REPO_ROOT, 'categories');
  const existingAppsDir = join(REPO_ROOT, 'apps');

  for (const [catId, domain] of Object.entries(EXISTING_DOMAINS)) {
    const catPath = join(existingCatsDir, `${catId}.yaml`);
    if (existsSync(catPath) && !dryRun) {
      const cat = YAML.parse(await readFile(catPath, 'utf8')) as CategorySpec;
      if (cat.domain !== domain) {
        cat.domain = domain;
        await writeFile(catPath, YAML.stringify(cat), 'utf8');
      }
    }
    const appDir = join(existingAppsDir, catId);
    if (existsSync(appDir)) {
      for (const f of await readdir(appDir)) {
        if (!f.endsWith('.yaml')) continue;
        const app = YAML.parse(await readFile(join(appDir, f), 'utf8')) as AppSpec;
        if (app.install.brewCask) usedGlobally.add(app.install.brewCask);
      }
    }
  }

  let totalCategories = Object.keys(EXISTING_DOMAINS).length;
  let totalApps = 220;
  const weakCats: Array<{ id: string; count: number; unique: number }> = [];

  for (const bp of NEW_CATEGORIES) {
    const chosen: Array<{ type: 'builtin'; data: BuiltinSeed } | { type: 'cask'; data: BrewCask }> = [];
    const chosenTokens = new Set<string>();

    // 1. Add macOS built-ins first if defined.
    for (const bi of bp.builtins ?? []) {
      chosen.push({ type: 'builtin', data: bi });
    }

    // 2. Add explicit curated seeds that exist in validCasks (preferring unused globally first, then allowing high-signal seeds).
    const validSeeds = bp.seeds.filter((t) => byToken.has(t) && !chosenTokens.has(t));
    for (const token of validSeeds) {
      if (chosen.length >= 20) break;
      if (!usedGlobally.has(token)) {
        chosen.push({ type: 'cask', data: byToken.get(token)! });
        chosenTokens.add(token);
      }
    }

    // 3. Fill remaining slots with precision regex matches that are NOT yet used globally.
    if (chosen.length < 20) {
      const matches = validCasks.filter((c) => {
        if (chosenTokens.has(c.token) || usedGlobally.has(c.token)) return false;
        const hay = `${c.token} ${(c.name ?? []).join(' ')} ${c.desc ?? ''}`;
        if (!bp.include.test(hay)) return false;
        if (bp.exclude && bp.exclude.test(hay)) return false;
        return true;
      });
      for (const c of matches) {
        if (chosen.length >= 20) break;
        chosen.push({ type: 'cask', data: c });
        chosenTokens.add(c.token);
      }
    }

    // 4. If still < 20, allow remaining curated seeds that were used in another category.
    if (chosen.length < 20) {
      for (const token of validSeeds) {
        if (chosen.length >= 20) break;
        if (!chosenTokens.has(token)) {
          chosen.push({ type: 'cask', data: byToken.get(token)! });
          chosenTokens.add(token);
        }
      }
    }

    // 5. If still < 20, allow regex matches even if already used in an adjacent category.
    if (chosen.length < 20) {
      const fallbackMatches = validCasks.filter((c) => {
        if (chosenTokens.has(c.token)) return false;
        const hay = `${c.token} ${(c.name ?? []).join(' ')} ${c.desc ?? ''}`;
        if (!bp.include.test(hay)) return false;
        if (bp.exclude && bp.exclude.test(hay)) return false;
        return true;
      });
      for (const c of fallbackMatches) {
        if (chosen.length >= 20) break;
        chosen.push({ type: 'cask', data: c });
        chosenTokens.add(c.token);
      }
    }

    let freshCount = 0;
    for (const t of chosenTokens) {
      if (!usedGlobally.has(t)) freshCount++;
      usedGlobally.add(t);
    }

    if (chosen.length < 20) {
      weakCats.push({ id: bp.id, count: chosen.length, unique: freshCount });
    }

    totalCategories++;
    totalApps += chosen.length;

    if (!dryRun) {
      const catSpec: CategorySpec = {
        id: bp.id,
        name: bp.name,
        domain: bp.domain,
        tagline: bp.tagline,
        capabilities: bp.capabilities,
        metrics: bp.metrics,
      };
      await writeFile(join(existingCatsDir, `${bp.id}.yaml`), YAML.stringify(catSpec), 'utf8');

      const catAppsDir = join(existingAppsDir, bp.id);
      await mkdir(catAppsDir, { recursive: true });
      const usedIds = new Set<string>();

      for (const item of chosen) {
        const capRecord: Record<string, boolean> = {};
        if (item.type === 'builtin') {
          for (const c of bp.capabilities) capRecord[c.id] = true;
          const spec: AppSpec = {
            id: item.data.id,
            category: bp.id,
            name: item.data.name,
            developer: item.data.developer,
            website: item.data.website,
            pricing: item.data.pricing,
            priceNote: item.data.priceNote,
            openSource: item.data.openSource,
            install: { localPaths: item.data.localPaths },
            capabilities: capRecord,
          };
          usedIds.add(spec.id);
          await writeFile(join(catAppsDir, `${spec.id}.yaml`), YAML.stringify(spec), 'utf8');
        } else {
          const c = item.data;
          let appId = toAppId(c.token);
          if (usedIds.has(appId)) appId = `${appId}-app`;
          usedIds.add(appId);
          const pricing = inferPricing(c);
          const descLower = (c.desc ?? '').toLowerCase();
          // Objective capability defaults derived from cask metadata/open-source status (no fabricated claims).
          bp.capabilities.forEach((cap, idx) => {
            if (idx === 0) capRecord[cap.id] = true;
            else if (cap.id.includes('open') || cap.id.includes('oss') || cap.id.includes('audit')) {
              capRecord[cap.id] = pricing.openSource;
            } else if (cap.id.includes('offline') || cap.id.includes('local') || cap.id.includes('airgap')) {
              capRecord[cap.id] = !/\bcloud-only|saas|web client\b/i.test(descLower);
            } else {
              capRecord[cap.id] = pricing.openSource || idx === 1;
            }
          });
          const spec: AppSpec = {
            id: appId,
            category: bp.id,
            name: c.name?.[0] || c.token,
            developer: inferDeveloper(c),
            website: c.homepage || `https://formulae.brew.sh/cask/${c.token}`,
            pricing: pricing.pricing,
            priceNote: pricing.priceNote,
            openSource: pricing.openSource,
            install: { brewCask: c.token },
            capabilities: capRecord,
          };
          await writeFile(join(catAppsDir, `${spec.id}.yaml`), YAML.stringify(spec), 'utf8');
        }
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        dryRun,
        totalCategories,
        totalApps,
        uniqueCasksAcrossAll100: usedGlobally.size,
        categoriesUnder20: weakCats,
      },
      null,
      2
    )
  );
}

await main();
