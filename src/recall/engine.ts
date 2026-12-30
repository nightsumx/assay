import type { AppSignals, AppSpec, AssayReport, CategorySpec, ParetoEntry } from '../schema/types.ts';
import { assessLockInRisk, type LockInAssessment } from '../scoring/lockin.ts';
import { computeParetoFrontier } from '../scoring/pareto.ts';

export interface RecallRecord {
  category: CategorySpec;
  app: AppSpec;
  report: AssayReport;
  pareto: ParetoEntry;
  lockIn: LockInAssessment | null;
  signals?: AppSignals | null;
}

export interface ParsedConstraint {
  id: string;
  label: string;
  kind: 'hard' | 'prefer';
}

export interface ParsedQuery {
  raw: string;
  categoryId: string | null;
  compareAppIds: string[];
  constraints: ParsedConstraint[];
  maxSizeMB: number | null;
  maxRamMB: number | null;
  flags: Record<string, boolean>;
}

export interface ConstraintCheck {
  id: string;
  label: string;
  status: 'pass' | 'partial' | 'fail';
  evidence: string;
}

export interface RecallMatch {
  record: RecallRecord;
  score: number;
  passed: number;
  total: number;
  checks: ConstraintCheck[];
}

export interface RecallResult {
  parsed: ParsedQuery;
  matches: RecallMatch[];
  groundedPrompt: string;
}

const CATEGORY_HINTS: Array<{ id: string; re: RegExp }> = [
  {
    id: 'notes',
    re: /(笔记|markdown|\bmd\b|写作|知识库|双链|大纲|\bpkm\b|\bnote\b|\bnotes\b|obsidian|typora|markedit|notion|logseq|siyuan|joplin)/i,
  },
  {
    id: 'screen-capture',
    re: /(截图|录屏|滚屏|长图|\bgif\b|\bocr\b|贴图|打码|screenshot|screen[\s-]?capture|screen[\s-]?record|snip|\bflick\b|cleanshot|shottr|pixpin|snipaste)/i,
  },
  {
    id: 'ai-coding-agents',
    re: /(工作台|写代码|编程|多\s*agent|智能体|worktree|ai\s*ide|coding\s*agent|workbench|t3[\s-]?code|\bfilo\b|conductor|\bcmux\b|\bcursor\b|opencode|antigravity|devin|windsurf|\bkiro\b|\btrae\b|\bzed\b|claude\s*code|codex)/i,
  },
];

function mb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

function ramMB(report: AssayReport): number | null {
  if (report.runtime.idleFootprintBytes != null) return mb(report.runtime.idleFootprintBytes);
  if (report.runtime.idleRssBytes != null) return mb(report.runtime.idleRssBytes);
  return null;
}

function isNativeStack(stack: string): boolean {
  return stack === 'native-swift-objc' || stack === 'native-rust';
}

export function parseUserQuery(rawQuery: string, records: RecallRecord[], explicitCategoryId?: string | null): ParsedQuery {
  const raw = rawQuery.trim();
  const lower = raw.toLowerCase();
  const flags: Record<string, boolean> = {};
  const constraints: ParsedConstraint[] = [];

  // 1. Detect explicit comparison targets (e.g. "T3 Code vs Cursor vs Filo")
  const compareAppIds: string[] = [];
  if (/(?:\bvs\b|对比|比较|pk)/i.test(raw)) {
    const seen = new Set<string>();
    for (const rec of records) {
      const nameLow = rec.app.name.toLowerCase();
      const idLow = rec.app.id.toLowerCase();
      if (nameLow.length >= 3 && (lower.includes(nameLow) || lower.includes(idLow))) {
        if (!seen.has(rec.app.id)) {
          seen.add(rec.app.id);
          compareAppIds.push(rec.app.id);
        }
      }
    }
  }

  // 2. Detect category
  let categoryId: string | null = explicitCategoryId ?? null;
  if (!categoryId) {
    for (const hint of CATEGORY_HINTS) {
      if (hint.re.test(raw)) {
        categoryId = hint.id;
        break;
      }
    }
  }
  if (!categoryId && compareAppIds.length > 0) {
    const first = records.find((r) => r.app.id === compareAppIds[0]);
    if (first) categoryId = first.category.id;
  }
  if (!categoryId) {
    const seenCats = new Map<string, CategorySpec>();
    for (const r of records) seenCats.set(r.category.id, r.category);
    for (const cat of seenCats.values()) {
      if (lower.includes(cat.id) || lower.includes(cat.name.toLowerCase())) {
        categoryId = cat.id;
        break;
      }
    }
  }

  // 3. Parse numeric size / RAM limits
  let maxSizeMB: number | null = null;
  let maxRamMB: number | null = null;
  const sizeMatch = raw.match(/(?:体积|大小|包|disk|size|<|小于|不超过)\s*[<≤]?\s*(\d+(?:\.\d+)?)\s*(mb|m|gb|g)/i)
    ?? raw.match(/(\d+(?:\.\d+)?)\s*(mb|m|gb|g)\s*(?:以内|以下)/i);
  if (sizeMatch && !/(内存|ram|memory)/i.test(sizeMatch[0])) {
    const val = Number(sizeMatch[1]);
    const unit = sizeMatch[2]!.toLowerCase();
    maxSizeMB = unit.startsWith('g') ? val * 1024 : val;
    constraints.push({ id: 'maxSizeMB', label: `Disk ≤ ${maxSizeMB} MB`, kind: 'hard' });
  }
  const ramMatch = raw.match(/(?:内存|ram|memory)\s*(?:小于|不超过|<|≤)?\s*(\d+(?:\.\d+)?)\s*(mb|m|gb|g)/i);
  if (ramMatch) {
    const val = Number(ramMatch[1]);
    const unit = ramMatch[2]!.toLowerCase();
    maxRamMB = unit.startsWith('g') ? val * 1024 : val;
    constraints.push({ id: 'maxRamMB', label: `Idle RAM ≤ ${maxRamMB} MB`, kind: 'hard' });
  }

  const addFlag = (id: string, label: string, re: RegExp, kind: 'hard' | 'prefer' = 'hard') => {
    if (re.test(raw)) {
      flags[id] = true;
      constraints.push({ id, label, kind });
    }
  };

  // 4. Universal constraints
  addFlag('nativeOnly', 'Native Swift / Rust', /(原生|native|swift|rust|不要\s*electron|非\s*electron|拒[绝]?electron|no\s*electron)/i, 'hard');
  addFlag('lightweight', 'Lightweight / Low RAM', /(最轻|轻快|轻量|不吃内存|省内存|低内存|小体积|lightweight|lightest|tiny|low\s*ram|low\s*memory|minimal)/i, 'prefer');
  addFlag('zeroTelemetry', '0 Telemetry SDKs', /(0\s*遥测|零遥测|无遥测|隐私|干净|不偷跑|zero\s*telemetry|no\s*telemetry|clean|private)/i, 'hard');
  addFlag('openSource', 'Open Source', /(开源|open[\s-]?source|\boss\b|\bmit\b|\bgpl\b)/i, 'hard');
  addFlag('noSubscription', 'No Subscription (Free / Buyout)', /(不要订阅|非订阅|买断|一次性|免费|no\s*sub|one-time|buyout|free)/i, 'hard');
  addFlag('lowLockIn', 'Low Lock-in / Future-Proof', /(未来.*收费|收费.*概率|不锁死|防锁死|不割韭菜|数据所有权|可迁移|永不跑路|low\s*lock[\s-]?in|no\s*lock[\s-]?in|future[\s-]?proof|own\s*my\s*data)/i, 'hard');
  addFlag('offline', '100% Offline / No Account', /(离线|免登录|不登录|不用账号|纯本地|offline|no\s*account|no\s*login|local[\s-]?only)/i, 'hard');
  addFlag('popular', 'High Adoption / Popular', /(热门|主流|用户多|用户量|装机量|口碑|popular|mainstream|widely\s*used|high\s*adoption)/i, 'prefer');
  addFlag('activeMaintenance', 'Actively Maintained', /(活跃|高频更新|发版频繁|持续维护|经常更新|不要停更|别停更|没停更|active|actively\s*maintained|frequently\s*updated|well[\s-]?maintained)/i, 'hard');
  addFlag('indieMaker', 'Indie / Solo Developer', /(个人开发|个人作品|独立开发|独立作者|indie|solo\s*dev)/i, 'prefer');
  addFlag('teamMaker', 'Team / Company Backed', /(团队开发|公司维护|大厂|企业级|team[\s-]?backed|company[\s-]?backed)/i, 'prefer');
  addFlag('matureApp', 'Mature / Battle-Tested', /(老牌|成熟稳定|多年历史|veteran|mature|battle[\s-]?tested)/i, 'prefer');

  // 5. Category-expert constraints
  if (categoryId === 'notes' || !categoryId) {
    addFlag('notes_plain_files', 'Plain Local Files (.md)', /(本地\s*markdown|本地文件|纯本地|本地\s*md|plain\s*files|local\s*files|local\s*markdown)/i, 'hard');
    addFlag('notes_full_md', 'Full Markdown (GFM/Math)', /(markdown|\bmd\b|语法|latex|公式|mermaid|\bgfm\b)/i, 'prefer');
    addFlag('notes_large_file', '100K+ Large File Smooth', /(大文件|百万行|100\s*万|10\s*万|不卡|卡顿|流畅|large\s*file|huge\s*file|100k|1m\s*lines)/i, 'hard');
    addFlag('notes_keyboard_vim', 'Vim & Keyboard First', /(vim|键盘|快捷键|手感|keyboard|shortcut)/i, 'hard');
    addFlag('notes_backlinks', 'Bi-directional Links', /(双链|图谱|backlink|wiki[\s-]?link|graph)/i, 'hard');
    addFlag('notes_live_preview', 'Live Markdown Preview', /(所见即所得|实时预览|wysiwyg|live\s*preview)/i, 'prefer');
  }
  if (categoryId === 'screen-capture' || !categoryId) {
    addFlag('cap_scroll', 'Scrolling Capture', /(长图|滚屏|滚动|scroll)/i, 'hard');
    addFlag('cap_ocr', 'Offline OCR / Translate', /(ocr|提字|文字识别|翻译|translate)/i, 'hard');
    addFlag('cap_record', 'Screen Recording / GIF', /(录屏|录像|视频|gif|mp4|record)/i, 'hard');
    addFlag('cap_pin', 'Desktop Pin', /(贴图|置顶|pin)/i, 'hard');
    addFlag('cap_rdo', 'RDO Compact Output', /(体积小|压缩|rdo|small\s*gif|small\s*mp4|compact)/i, 'prefer');
    addFlag('cap_zero_chrome', 'Zero-Chrome Fast Flow', /(极简|一步|直接复制|不打扰|zero[\s-]?chrome|instant|clipboard)/i, 'prefer');
  }
  if (categoryId === 'ai-coding-agents' || !categoryId) {
    addFlag('ai_multi_agent', 'Multi-Agent Orchestrator', /(多\s*agent|多智能体|并行|编排|orchestrat|parallel|multi[\s-]?agent)/i, 'hard');
    addFlag('ai_worktree', 'Built-in Git Worktrees', /(worktree|分支隔离|隔离)/i, 'hard');
    addFlag('ai_byok', 'BYOK / Provider Freedom', /(byok|自带\s*key|自定义模型|本地模型|ollama|不锁厂商|多模型|claude\s*code|codex|provider\s*freedom)/i, 'hard');
    addFlag('ai_diff', 'Inline Diff & Revert', /(diff|回滚|审阅|checkpoint|review)/i, 'prefer');
    addFlag('ai_mcp', 'MCP Support', /(\bmcp\b)/i, 'hard');
    addFlag('ai_terminal', 'Terminal / GPU Mux', /(终端|terminal|ghostty|tmux|\bmux\b)/i, 'prefer');
  }

  return { raw, categoryId, compareAppIds, constraints, maxSizeMB, maxRamMB, flags };
}

function evaluateRecord(rec: RecallRecord, parsed: ParsedQuery): RecallMatch {
  const { app, report, pareto, lockIn, signals } = rec;
  const size = mb(report.bundle.logicalBytes);
  const ram = ramMB(report);
  const telCount = report.bundle.staticTelemetrySdks.length;
  const rubric = app.expert?.rubric ?? {};
  const checks: ConstraintCheck[] = [];

  const push = (id: string, label: string, status: 'pass' | 'partial' | 'fail', evidence: string) => {
    checks.push({ id, label, status, evidence });
  };

  if (parsed.maxSizeMB != null) {
    push(
      'maxSizeMB',
      `Disk ≤ ${parsed.maxSizeMB} MB`,
      size <= parsed.maxSizeMB ? 'pass' : 'fail',
      `${size} MB on disk`
    );
  }
  if (parsed.maxRamMB != null) {
    if (ram == null) {
      push('maxRamMB', `Idle RAM ≤ ${parsed.maxRamMB} MB`, 'partial', 'VM RAM unmeasured');
    } else {
      push(
        'maxRamMB',
        `Idle RAM ≤ ${parsed.maxRamMB} MB`,
        ram <= parsed.maxRamMB ? 'pass' : 'fail',
        `${ram} MB VM footprint`
      );
    }
  }
  if (parsed.flags.nativeOnly) {
    const ok = isNativeStack(report.bundle.runtimeStack);
    const partial = report.bundle.runtimeStack === 'tauri' || report.bundle.runtimeStack === 'qt';
    push(
      'nativeOnly',
      'Native Swift / Rust',
      ok ? 'pass' : partial ? 'partial' : 'fail',
      `${report.bundle.runtimeStack} (${size} MB)`
    );
  }
  if (parsed.flags.lightweight) {
    const ok = size <= 60 && (ram == null || ram <= 90);
    const partial = size <= 200 && (ram == null || ram <= 200);
    push(
      'lightweight',
      'Lightweight / Low RAM',
      ok ? 'pass' : partial ? 'partial' : 'fail',
      `${size} MB disk${ram != null ? ` · ${ram} MB VM RAM` : ''}`
    );
  }
  if (parsed.flags.zeroTelemetry) {
    push(
      'zeroTelemetry',
      '0 Telemetry SDKs',
      telCount === 0 ? 'pass' : 'fail',
      telCount === 0 ? '0 static SDKs' : `${telCount} SDKs (${report.bundle.staticTelemetrySdks.join(', ')})`
    );
  }
  if (parsed.flags.openSource) {
    push('openSource', 'Open Source', app.openSource ? 'pass' : 'fail', app.openSource ? app.priceNote : 'Closed source');
  }
  if (parsed.flags.noSubscription) {
    const ok = app.pricing === 'free-oss' || app.pricing === 'free-closed' || app.pricing === 'one-time-buyout' || app.pricing === 'built-in';
    const partial = app.pricing === 'freemium';
    push('noSubscription', 'No Subscription', ok ? 'pass' : partial ? 'partial' : 'fail', `${app.pricing} (${app.priceNote})`);
  }
  if (parsed.flags.lowLockIn) {
    if (lockIn) {
      push(
        'lowLockIn',
        'Low Lock-in / Future-Proof',
        lockIn.level === 'low' ? 'pass' : lockIn.level === 'medium' ? 'partial' : 'fail',
        `${lockIn.level} risk · ${lockIn.factors.slice(0, 3).join(', ')}`
      );
    } else {
      push(
        'lowLockIn',
        'Low Lock-in / Future-Proof',
        app.openSource ? 'pass' : 'partial',
        app.openSource ? 'Open source' : app.priceNote
      );
    }
  }
  if (parsed.flags.offline) {
    const noAcct = app.expert?.lockIn ? !app.expert.lockIn.accountRequired : app.capabilities['offline-full'] === true;
    const privLocal = rubric['privacy-locality'] === '100-offline-local' || app.capabilities['offline-full'] === true;
    const ok = noAcct && (privLocal || app.expert?.lockIn.storageFormat !== 'cloud-first');
    push(
      'offline',
      '100% Offline / No Account',
      ok ? 'pass' : noAcct ? 'partial' : 'fail',
      noAcct ? 'No account required' : 'Account / cloud required'
    );
  }
  if (parsed.flags.popular) {
    const inst = signals?.brewInstalls365d ?? null;
    const stars = signals?.githubStars ?? null;
    if (inst == null && stars == null) {
      push('popular', 'High Adoption / Popular', 'partial', 'No install / star signal');
    } else {
      const ok = (inst != null && inst >= 10_000) || (stars != null && stars >= 5_000);
      const part = (inst != null && inst >= 1_500) || (stars != null && stars >= 1_000);
      const parts = [
        inst != null ? `${inst.toLocaleString()} brew/yr` : null,
        stars != null ? `★ ${stars.toLocaleString()}` : null,
      ].filter(Boolean);
      push('popular', 'High Adoption / Popular', ok ? 'pass' : part ? 'partial' : 'fail', parts.join(' · '));
    }
  }
  if (parsed.flags.activeMaintenance) {
    if (!signals || (signals.releases1y == null && !signals.deprecated && !signals.disabled)) {
      push('activeMaintenance', 'Actively Maintained', 'partial', 'Release cadence unmeasured');
    } else if (signals.deprecated || signals.disabled) {
      push('activeMaintenance', 'Actively Maintained', 'fail', signals.disabled ? 'Disabled in Homebrew' : 'Deprecated');
    } else {
      const r1y = signals.releases1y ?? 0;
      const ok = signals.status === 'active' || r1y >= 4;
      const part = signals.status === 'regular' || r1y >= 1;
      push(
        'activeMaintenance',
        'Actively Maintained',
        ok ? 'pass' : part ? 'partial' : 'fail',
        `${r1y}/yr${signals.lastReleaseAt ? ` · last ${signals.lastReleaseAt}` : ''}`
      );
    }
  }
  if (parsed.flags.indieMaker) {
    const mk = signals?.makerType;
    push(
      'indieMaker',
      'Indie / Solo Developer',
      mk === 'indie' ? 'pass' : mk == null ? 'partial' : 'fail',
      mk ? `${mk}${signals?.makerEntity ? ` (${signals.makerEntity})` : ''}` : 'Unverified'
    );
  }
  if (parsed.flags.teamMaker) {
    const mk = signals?.makerType;
    push(
      'teamMaker',
      'Team / Company Backed',
      mk === 'team' ? 'pass' : mk == null ? 'partial' : 'fail',
      mk ? `${mk}${signals?.makerEntity ? ` (${signals.makerEntity})` : ''}` : 'Unverified'
    );
  }
  if (parsed.flags.matureApp) {
    const y = signals?.bornYear ?? null;
    push(
      'matureApp',
      'Mature / Battle-Tested',
      y == null ? 'partial' : y <= 2020 ? 'pass' : y <= 2022 ? 'partial' : 'fail',
      y != null ? `Born ${signals?.bornSource === 'brew-cask' ? '≤' : ''}${y}` : 'Unverified'
    );
  }

  // Notes expert checks
  if (parsed.flags.notes_plain_files) {
    const ok = app.capabilities['local-files'] === true || app.expert?.lockIn.storageFormat === 'plain-files';
    push('notes_plain_files', 'Plain Local Files', ok ? 'pass' : 'fail', ok ? 'Plain .md files on disk' : (app.expert?.lockIn.storageFormat ?? 'Non-plain storage'));
  }
  if (parsed.flags.notes_full_md) {
    const v = rubric['markdown-fidelity'];
    push(
      'notes_full_md',
      'Full Markdown',
      v === 'full-gfm-math' ? 'pass' : v === 'standard-md' ? 'partial' : 'fail',
      v ?? 'Unrated'
    );
  }
  if (parsed.flags.notes_large_file) {
    const v = rubric['large-file-scale'];
    push(
      'notes_large_file',
      '100K+ Large File',
      v === 'native-100k-plus' ? 'pass' : v === 'virtualized-10k' ? 'partial' : 'fail',
      v ?? 'Unrated'
    );
  }
  if (parsed.flags.notes_keyboard_vim) {
    const v = rubric['keyboard-ergonomics'];
    push(
      'notes_keyboard_vim',
      'Vim & Keyboard',
      v === 'vim-full-keyboard' ? 'pass' : v === 'rich-shortcuts' ? 'partial' : 'fail',
      v ?? 'Unrated'
    );
  }
  if (parsed.flags.notes_backlinks) {
    const ok = app.capabilities['backlinks'] === true;
    push('notes_backlinks', 'Backlinks', ok ? 'pass' : 'fail', ok ? 'Bi-directional links' : 'No built-in backlinks');
  }
  if (parsed.flags.notes_live_preview) {
    const ok = app.capabilities['wysiwyg-md'] === true;
    push('notes_live_preview', 'Live Preview', ok ? 'pass' : 'fail', ok ? 'Inline live Markdown' : 'Plain / split only');
  }

  // Screen capture expert checks
  if (parsed.flags.cap_scroll) {
    const ok = app.capabilities['scrolling-capture'] === true;
    push('cap_scroll', 'Scrolling Capture', ok ? 'pass' : 'fail', ok ? 'Supported' : 'Not supported');
  }
  if (parsed.flags.cap_ocr) {
    const ok = app.capabilities['offline-ocr'] === true;
    const tr = rubric['annotation-depth'] === 'full-ocr-translate';
    push('cap_ocr', 'Offline OCR / Translate', ok ? 'pass' : 'fail', tr ? 'Offline OCR + In-Place Translate' : ok ? 'Offline OCR' : 'No offline OCR');
  }
  if (parsed.flags.cap_record) {
    const ok = app.capabilities['screen-recording'] === true;
    push('cap_record', 'Video / GIF', ok ? 'pass' : 'fail', ok ? 'MP4 / GIF capture' : 'Screenshot only');
  }
  if (parsed.flags.cap_pin) {
    const ok = app.capabilities['desktop-pin'] === true;
    push('cap_pin', 'Desktop Pin', ok ? 'pass' : 'fail', ok ? 'Floating desktop pins' : 'No desktop pin');
  }
  if (parsed.flags.cap_rdo) {
    const v = rubric['compression-rdo'];
    push('cap_rdo', 'RDO Compression', v === 'rdo-optimal' ? 'pass' : v === 'standard-codec' ? 'partial' : 'fail', v ?? 'Unrated');
  }
  if (parsed.flags.cap_zero_chrome) {
    const v = rubric['workflow-friction'];
    push('cap_zero_chrome', 'Zero-Chrome Fast Flow', v === 'zero-chrome-instant' ? 'pass' : v === 'hud-balanced' ? 'partial' : 'fail', v ?? 'Unrated');
  }

  // AI coding workbench expert checks
  if (parsed.flags.ai_multi_agent) {
    const v = rubric['workbench-type'];
    const ok = v === 'multi-agent-orchestrator' || v === 'terminal-agent-mux';
    push('ai_multi_agent', 'Multi-Agent Orchestrator', ok ? 'pass' : v === 'agentic-ide' ? 'partial' : 'fail', v ?? 'Unrated');
  }
  if (parsed.flags.ai_worktree) {
    const v = rubric['worktree-isolation'];
    push('ai_worktree', 'Git Worktree Isolation', v === 'native-worktree' ? 'pass' : v === 'branch-manual' ? 'partial' : 'fail', v ?? 'Unrated');
  }
  if (parsed.flags.ai_byok) {
    const v = rubric['provider-freedom'];
    const ok = v === 'multi-agent-byok' || v === 'byok-models' || app.capabilities.byok === true;
    push('ai_byok', 'BYOK / Provider Freedom', v === 'multi-agent-byok' ? 'pass' : ok ? 'partial' : 'fail', v ?? (app.capabilities.byok ? 'BYOK supported' : 'Vendor locked'));
  }
  if (parsed.flags.ai_diff) {
    const v = rubric['diff-review'];
    push('ai_diff', 'Diff & Checkpoint', v === 'inline-hunk-revert' ? 'pass' : v === 'side-by-side-diff' ? 'partial' : 'fail', v ?? 'Unrated');
  }
  if (parsed.flags.ai_mcp) {
    const ok = app.capabilities.mcp_support === true;
    push('ai_mcp', 'MCP Support', ok ? 'pass' : 'fail', ok ? 'MCP tools supported' : 'No MCP');
  }
  if (parsed.flags.ai_terminal) {
    const v = rubric['workbench-type'];
    push('ai_terminal', 'Terminal-First', v === 'terminal-agent-mux' ? 'pass' : app.capabilities.terminal_run ? 'partial' : 'fail', v ?? 'Terminal runner');
  }

  // Deterministic transparent scoring:
  // Primary: constraint satisfaction; Secondary: Pareto frontier, native/lightweight disk & RAM, 0 telemetry.
  let passed = 0;
  let constraintScore = 0;
  for (const c of checks) {
    if (c.status === 'pass') {
      passed++;
      constraintScore += 100;
    } else if (c.status === 'partial') {
      constraintScore += 45;
    } else {
      constraintScore -= 55;
    }
  }

  const normalizedConstraint = checks.length > 0 ? constraintScore / checks.length : 50;
  const paretoBonus = pareto.isParetoOptimal ? 12 : 0;
  const capBonus = pareto.capabilityScore * 14;
  const sizeBonus = Math.max(0, 12 - Math.log10(Math.max(1, size)) * 3.5);
  const ramBonus = ram != null ? Math.max(0, 8 - Math.log10(Math.max(10, ram)) * 2.5) : 0;
  const telPenalty = telCount * 8;
  const lockInBonus = lockIn ? (lockIn.level === 'low' ? 6 : lockIn.level === 'medium' ? 2 : -4) : 0;
  const maintPenalty = signals?.disabled || signals?.deprecated ? 12 : signals?.status === 'dormant' ? 5 : 0;

  const score = Number((normalizedConstraint + paretoBonus + capBonus + sizeBonus + ramBonus + lockInBonus - telPenalty - maintPenalty).toFixed(2));
  return { record: rec, score, passed, total: checks.length, checks };
}

export function buildGroundedPrompt(parsed: ParsedQuery, topMatches: RecallMatch[]): string {
  const lines: string[] = [
    'You are an objective macOS software advisor. Answer ONLY from the verified empirical dataset below (real .app bundle X-Ray, Tart macOS VM phys_footprint RAM, static telemetry SDK scan, and factual lock-in / domain rubrics). Never invent specs or quote marketing claims.',
    '',
    `User request: ${parsed.raw}`,
    parsed.constraints.length > 0
      ? `Parsed constraints: ${parsed.constraints.map((c) => c.label).join(' | ')}`
      : 'Parsed constraints: General best-in-category pick',
    '',
    'Verified candidates (ranked by constraint satisfaction & Pareto efficiency):',
  ];

  for (const m of topMatches.slice(0, 8)) {
    const { app, report, pareto, lockIn, signals } = m.record;
    const size = mb(report.bundle.logicalBytes);
    const ram = ramMB(report);
    const tel = report.bundle.staticTelemetrySdks.length === 0
      ? '0 SDKs'
      : `${report.bundle.staticTelemetrySdks.length} SDKs (${report.bundle.staticTelemetrySdks.join(', ')})`;
    const rubricStr = app.expert?.rubric
      ? Object.entries(app.expert.rubric).map(([k, v]) => `${k}=${v}`).join(', ')
      : '';
    const lockStr = lockIn ? `lockIn=${lockIn.level} (${lockIn.factors.join('; ')})` : '';
    const sigParts = [
      signals?.brewInstalls365d != null ? `brew365d=${signals.brewInstalls365d.toLocaleString()}` : null,
      signals?.githubStars != null ? `ghStars=${signals.githubStars.toLocaleString()}` : null,
      signals?.releases1y != null ? `releases1y=${signals.releases1y}${signals.lastReleaseAt ? ` (last ${signals.lastReleaseAt})` : ''}` : null,
      signals?.bornYear != null ? `born=${signals.bornSource === 'brew-cask' ? '<=' : ''}${signals.bornYear}` : null,
      signals?.makerType ? `maker=${signals.makerType}${signals.makerEntity ? `(${signals.makerEntity})` : ''}` : null,
      app.openSource ? `source=open-source${signals?.licenseSpdx ? `(${signals.licenseSpdx})` : ''}` : 'source=closed',
      signals?.status ? `status=${signals.status}` : null,
    ].filter(Boolean);
    lines.push(
      `- ${app.name} [${app.category}] | ${report.bundle.runtimeStack} | ${size} MB disk | ${ram != null ? `${ram} MB VM RAM` : 'VM RAM unmeasured'} | ${tel} | ${app.pricing} (${app.priceNote}) | caps=${pareto.capabilityCount}/${pareto.capabilityTotal}${pareto.isParetoOptimal ? ' (Pareto optimal)' : ''}${sigParts.length ? ` | ${sigParts.join(', ')}` : ''}`
    );
    if (app.expert?.summary) lines.push(`  Summary: ${app.expert.summary}`);
    if (rubricStr) lines.push(`  Rubric: ${rubricStr}`);
    if (lockStr) lines.push(`  Lock-in: ${lockStr}`);
    if (m.checks.length > 0) {
      lines.push(`  Checks: ${m.checks.map((c) => `[${c.status.toUpperCase()}] ${c.label}: ${c.evidence}`).join(' ; ')}`);
    }
  }

  lines.push('', 'Recommend the best 1-3 options for this user, explicitly stating concrete trade-offs with exact numbers from above.');
  return lines.join('\n');
}

export function recommendFromRecords(
  query: string,
  records: RecallRecord[],
  opts: { categoryId?: string | null; limit?: number } = {}
): RecallResult {
  const parsed = parseUserQuery(query, records, opts.categoryId);
  let pool = records;

  if (parsed.compareAppIds.length >= 2) {
    const idSet = new Set(parsed.compareAppIds);
    const byId = new Map<string, RecallRecord>();
    for (const r of records) {
      if (!idSet.has(r.app.id)) continue;
      const prev = byId.get(r.app.id);
      if (!prev || (parsed.categoryId && r.category.id === parsed.categoryId && prev.category.id !== parsed.categoryId)) {
        byId.set(r.app.id, r);
      }
    }
    if (byId.size > 0) pool = [...byId.values()];
  } else if (parsed.categoryId) {
    const inCat = records.filter((r) => r.category.id === parsed.categoryId);
    if (inCat.length > 0) pool = inCat;
  } else if (parsed.raw.length > 0 && parsed.constraints.length === 0) {
    const tokens = parsed.raw.toLowerCase().split(/\s+/).filter(Boolean);
    const textMatched = records.filter((r) => {
      const hay = `${r.app.name} ${r.app.developer} ${r.category.name} ${r.app.expert?.summary ?? ''} ${r.app.priceNote}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
    if (textMatched.length > 0) pool = textMatched;
  }

  const evaluated = pool.map((rec) => evaluateRecord(rec, parsed));
  evaluated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.record.report.bundle.logicalBytes - b.record.report.bundle.logicalBytes;
  });

  const limit = opts.limit ?? 8;
  const matches = evaluated.slice(0, limit);
  const groundedPrompt = buildGroundedPrompt(parsed, matches);
  return { parsed, matches, groundedPrompt };
}

export function buildRecallRecords(
  categories: CategorySpec[],
  appsByCat: Map<string, AppSpec[]>,
  reportsByCat: Map<string, Map<string, AssayReport>>,
  signalsByApp?: Map<string, AppSignals>
): RecallRecord[] {
  const out: RecallRecord[] = [];
  for (const cat of categories) {
    const apps = appsByCat.get(cat.id) ?? [];
    const reports = reportsByCat.get(cat.id) ?? new Map<string, AssayReport>();
    const pareto = computeParetoFrontier(cat, apps, reports);
    const paretoById = new Map(pareto.map((p) => [p.appId, p]));
    for (const app of apps) {
      const report = reports.get(app.id);
      const p = paretoById.get(app.id);
      if (!report || !p) continue;
      out.push({
        category: cat,
        app,
        report,
        pareto: p,
        lockIn: assessLockInRisk(app),
        signals: signalsByApp?.get(`${cat.id}/${app.id}`) ?? null,
      });
    }
  }
  return out;
}
