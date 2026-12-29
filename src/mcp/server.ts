import {
  loadAppsForCategory,
  loadCategories,
  loadReportsForCategory,
  loadSignals,
} from '../registry/loader.ts';
import { buildRecallRecords, recommendFromRecords, type RecallRecord } from '../recall/engine.ts';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'recommend_software',
    description:
      'Recommend the best macOS software for a user request using pure verified .app X-Ray disk size, runtime stack, static telemetry SDKs, Tart VM RAM, objective lock-in risk, and expert domain rubrics.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Natural language user requirements in English or Chinese.' },
        category: { type: 'string', description: 'Optional category ID (e.g. notes, screen-capture, ai-coding-agents).' },
        limit: { type: 'number', description: 'Max recommendations to return (default 5).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'inspect_software',
    description:
      'Return the complete raw verified X-Ray audit, VM runtime probe, lock-in risk factors, and expert rubric for a specific macOS app.',
    inputSchema: {
      type: 'object',
      properties: {
        app_id: { type: 'string', description: 'App slug or name (e.g. t3-code, flick, markedit, obsidian).' },
        category: { type: 'string', description: 'Optional category ID to disambiguate.' },
      },
      required: ['app_id'],
    },
  },
  {
    name: 'compare_software',
    description:
      'Side-by-side verified comparison of 2 or more macOS apps across physical weight, stack, telemetry, VM RAM, lock-in risk, and expert rubric.',
    inputSchema: {
      type: 'object',
      properties: {
        app_ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of app IDs or names to compare.',
        },
      },
      required: ['app_ids'],
    },
  },
  {
    name: 'list_categories',
    description: 'List available macOS categories in the assay verified truth database.',
    inputSchema: {
      type: 'object',
      properties: {
        deep_only: { type: 'boolean', description: 'If true, only list deep expert-benchmarked flagship categories.' },
      },
    },
  },
];

async function loadAllRecords(repoRoot: string): Promise<RecallRecord[]> {
  const [categories, signalsByApp] = await Promise.all([
    loadCategories(repoRoot),
    loadSignals(repoRoot),
  ]);
  const appsByCat = new Map();
  const reportsByCat = new Map();
  await Promise.all(
    categories.map(async (cat) => {
      const [apps, reports] = await Promise.all([
        loadAppsForCategory(repoRoot, cat.id),
        loadReportsForCategory(repoRoot, cat.id),
      ]);
      appsByCat.set(cat.id, apps);
      reportsByCat.set(cat.id, reports);
    })
  );
  return buildRecallRecords(categories, appsByCat, reportsByCat, signalsByApp);
}

function summarizeRecord(rec: RecallRecord) {
  const { app, report, pareto, lockIn, category, signals } = rec;
  return {
    id: app.id,
    name: app.name,
    category: category.id,
    categoryName: category.name,
    version: report.bundle.shortVersion ?? report.bundle.version,
    diskMB: Number((report.bundle.logicalBytes / (1024 * 1024)).toFixed(2)),
    runtimeStack: report.bundle.runtimeStack,
    arch: report.bundle.arch,
    telemetrySdks: report.bundle.staticTelemetrySdks,
    idleRamMB: pareto.idleMemoryMB,
    coldStartMs: report.runtime.coldStartMs,
    outboundDomains: report.runtime.outboundDomains,
    pricing: app.pricing,
    priceNote: app.priceNote,
    openSource: app.openSource,
    brewCask: app.install.brewCask ?? null,
    website: app.website,
    paretoOptimal: pareto.isParetoOptimal,
    capabilities: app.capabilities,
    expertSummary: app.expert?.summary ?? null,
    expertRubric: app.expert?.rubric ?? null,
    lockInRisk: lockIn,
    signals: signals ?? null,
  };
}

export async function handleMcpRequest(
  req: JsonRpcRequest,
  records: RecallRecord[]
): Promise<Record<string, unknown> | null> {
  if (req.method === 'notifications/initialized') return null;

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'assay-mcp', version: '0.2.0' },
      },
    };
  }

  if (req.method === 'tools/list') {
    return { jsonrpc: '2.0', id: req.id ?? null, result: { tools: TOOLS } };
  }

  if (req.method === 'tools/call') {
    const params = (req.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
    const toolName = params.name;
    const args = params.arguments ?? {};

    let payload: unknown;
    if (toolName === 'recommend_software') {
      const query = String(args.query ?? '');
      const categoryId = args.category ? String(args.category) : null;
      const limit = Math.min(20, Math.max(1, Number(args.limit ?? 5) || 5));
      const res = recommendFromRecords(query, records, { categoryId, limit });
      payload = {
        parsedConstraints: res.parsed.constraints,
        detectedCategory: res.parsed.categoryId,
        recommendations: res.matches.map((m) => ({
          score: m.score,
          passedConstraints: `${m.passed}/${m.total}`,
          checks: m.checks,
          app: summarizeRecord(m.record),
        })),
      };
    } else if (toolName === 'inspect_software') {
      const needle = String(args.app_id ?? '').toLowerCase();
      const cat = args.category ? String(args.category) : null;
      const hit = records.find(
        (r) =>
          (!cat || r.category.id === cat) &&
          (r.app.id.toLowerCase() === needle || r.app.name.toLowerCase() === needle)
      );
      payload = hit ? summarizeRecord(hit) : { error: `App '${args.app_id}' not found` };
    } else if (toolName === 'compare_software') {
      const needles = (Array.isArray(args.app_ids) ? args.app_ids : []).map((x) => String(x).toLowerCase());
      const hits = needles
        .map((n) => records.find((r) => r.app.id.toLowerCase() === n || r.app.name.toLowerCase() === n))
        .filter((r): r is RecallRecord => Boolean(r));
      payload = { count: hits.length, apps: hits.map(summarizeRecord) };
    } else if (toolName === 'list_categories') {
      const deepOnly = Boolean(args.deep_only);
      const byCat = new Map<string, { id: string; name: string; domain: string; deepBenchmarked: boolean; measured: number }>();
      for (const r of records) {
        if (deepOnly && !r.category.deepBenchmarked) continue;
        const prev = byCat.get(r.category.id);
        if (prev) prev.measured++;
        else {
          byCat.set(r.category.id, {
            id: r.category.id,
            name: r.category.name,
            domain: r.category.domain ?? 'Other',
            deepBenchmarked: Boolean(r.category.deepBenchmarked),
            measured: 1,
          });
        }
      }
      payload = Array.from(byCat.values());
    } else {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      },
    };
  }

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

export async function runMcpStdioServer(repoRoot: string): Promise<void> {
  const records = await loadAllRecords(repoRoot);
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of Bun.stdin.stream()) {
    buf += decoder.decode(chunk, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const req = JSON.parse(line) as JsonRpcRequest;
        const res = await handleMcpRequest(req, records);
        if (res) {
          process.stdout.write(`${JSON.stringify(res)}\n`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: msg } })}\n`);
      }
    }
  }
}
