import { manifestToYaml, parseManifest, TEMPLATE_MAP, toolsFor, type Manifest } from '@agentut/shared';
import { makeTgz } from '@agentut/shared/pack';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { parse, stringify } from 'yaml';

export interface TestCase { input: string; expected: string; required?: boolean }
const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist-local', '.DS_Store', '.agentut.json', '.env']);
export async function readProject(dir: string): Promise<{ files: Map<string, Uint8Array>; manifest: Manifest; tests: TestCase[] }> {
  const files = new Map<string, Uint8Array>(); let bytes = 0; /** Rust keeps its work in `target`, and `sample` is a folder for trial runs. */ const own = (await stat(join(dir, 'Cargo.toml')).catch(() => null)) ? [join(dir, 'target'), join(dir, 'sample')] : [];
  const walk = async (d: string) => { for (const e of await readdir(d, { withFileTypes: true })) { if (SKIP.has(e.name) || e.name.startsWith('.env')) continue; const p = join(d, e.name); if (own.includes(p)) continue; if (e.isDirectory()) await walk(p); else if (e.isFile()) { const s = await stat(p); bytes += s.size; if (files.size > 2000 || bytes > 60_000_000) throw new Error('The project is too large: up to 2000 files and 60 MB'); files.set(relative(dir, p).split('\\').join('/'), await readFile(p)); } } };
  await walk(dir); const y = files.get('agent.yaml'); if (!y) throw new Error('There is no agent.yaml here. Start with: agentut init'); const m = parseManifest(Buffer.from(y).toString('utf8')); if (!m.ok) throw new Error(`agent.yaml has mistakes:\n${m.errors.map((e) => `  ${e.path}: ${e.message}`).join('\n')}`);
  const t = files.get('tests.yaml'); return { files, manifest: m.manifest, tests: t ? (parse(Buffer.from(t).toString('utf8')) as TestCase[] | null) ?? [] : [] };
}
export const pack = (files: Map<string, Uint8Array>) => makeTgz(files);

/** The task loop is the same in both languages: model, tools, model again. */
const NODE = (tools: string) => `import { agent, ToolError } from '@agentut/sdk';
import { INSTRUCTIONS, TOOLS } from './instructions.mjs';

agent(async (ctx) => {
  const settings = Object.entries(ctx.settings).map(([k, v]) => \`- \${k}: \${v}\`).join('\\n');
  const system = \`\${INSTRUCTIONS}\\n\\nSettings of the user:\\n\${settings}\`;
  const messages = [...ctx.history, { role: 'user', content: ctx.task }];
  ctx.progress('Working on the task');
  for (;;) {
    const answer = await ctx.model({ system, messages, tools: TOOLS });
    const text = answer.content.filter((b) => b.type === 'text').map((b) => b.text).join('\\n');
    if (answer.stop_reason !== 'tool_use') return text;
    messages.push({ role: 'assistant', content: answer.content });
    const results = [];
    for (const use of answer.content.filter((b) => b.type === 'tool_use')) {
      try {
        const out = await ctx.tool(use.name.replace('-', '.'), use.input);
        results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(out) });
      } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        // A declined action is an answer too: the agent finishes what it can and says what was not done.
        results.push({ type: 'tool_result', tool_use_id: use.id, content: e.message, is_error: true });
      }
    }
    messages.push({ role: 'user', content: results });
  }
});
`;
const PY = `import json

from agentut import agent, ToolError
from instructions import INSTRUCTIONS, TOOLS


@agent
def run(ctx):
    settings = "\\n".join(f"- {k}: {v}" for k, v in ctx.settings.items())
    system = f"{INSTRUCTIONS}\\n\\nSettings of the user:\\n{settings}"
    messages = [*ctx.history, {"role": "user", "content": ctx.task}]
    ctx.progress("Working on the task")
    while True:
        answer = ctx.model(messages, system=system, tools=TOOLS)
        if answer["stop_reason"] != "tool_use":
            return "\\n".join(b["text"] for b in answer["content"] if b["type"] == "text")
        messages.append({"role": "assistant", "content": answer["content"]})
        results = []
        for use in (b for b in answer["content"] if b["type"] == "tool_use"):
            try:
                out = ctx.tool(use["name"].replace("-", "."), use["input"])
                results.append({"type": "tool_result", "tool_use_id": use["id"], "content": json.dumps(out)})
            except ToolError as error:
                # A declined action is an answer too: the agent finishes what it can and says what was not done.
                results.append({"type": "tool_result", "tool_use_id": use["id"], "content": str(error), "is_error": True})
        messages.append({"role": "user", "content": results})
`;
export async function createProject(dir: string, id: string, template: string, lang: 'node' | 'python' | 'builder'): Promise<string[]> {
  const t = TEMPLATE_MAP.get(template); if (!t) throw new Error(`Unknown template. Choose one of: ${[...TEMPLATE_MAP.keys()].join(', ')}`); if (await stat(join(dir, 'agent.yaml')).catch(() => null)) throw new Error('There is an agent.yaml in this folder already');
  const { instructions, ...rest } = t.manifest; const head = { id, version: '1.0.0', format: lang === 'builder' ? 'builder' : 'package', segment: ['b2c'] }; const base = lang === 'builder' ? { ...head, instructions, ...rest } : { ...head, runtime: lang, entry: lang === 'node' ? 'main.mjs' : 'main.py', ...rest };
  const tools = toolsFor(t.manifest as any); const out: Record<string, string> = { 'agent.yaml': `# What this agent may do. People see these reasons before they allow access.\n${manifestToYaml(base)}`, 'tests.yaml': `# At least five examples are needed before the first check.\n${stringify(t.tests)}`, 'README.md': `# ${t.name}\n\n${t.about}.\n\n- \`agentut test\` runs the examples on made-up data with the same rules as the sandbox\n- \`agentut scan\` looks for keys, risky code and access without a reason\n- \`agentut push\` uploads a draft, \`agentut submit\` sends it to the checks\n`, '.gitignore': 'node_modules\n__pycache__\n.env*\n' };
  if (lang === 'node') { out['main.mjs'] = NODE(''); out['instructions.mjs'] = `export const INSTRUCTIONS = ${JSON.stringify(instructions)};\n\nexport const TOOLS = ${JSON.stringify(tools, null, 2)};\n`; out['package.json'] = `${JSON.stringify({ name: id, version: '1.0.0', private: true, type: 'module' }, null, 2)}\n`; }
  if (lang === 'python') { out['main.py'] = PY; out['instructions.py'] = `import json\n\nINSTRUCTIONS = ${JSON.stringify(instructions)}\n\nTOOLS = json.loads(r"""${JSON.stringify(tools, null, 2)}""")\n`; out['requirements.txt'] = ''; }
  for (const [n, d] of Object.entries(out)) { await mkdir(dirname(join(dir, n)), { recursive: true }); await writeFile(join(dir, n), d); } return Object.keys(out);
}
/** A simple comparison for local tests. The lab of Agentut also asks a model to compare the meaning. */
export function looksRight(expected: string, output: string): boolean {
  const words = [...new Set(expected.toLowerCase().match(/[a-z0-9.]{4,}/g) ?? [])].filter((w) => !['that', 'with', 'says', 'from', 'this', 'names', 'mentions', 'short', 'list', 'table', 'does', 'hold', 'files', 'summary', 'answer', 'comes', 'file'].includes(w)); if (!words.length) return output.trim().length > 0; const o = output.toLowerCase(); return words.filter((w) => o.includes(w.replace(/\.$/, ''))).length / words.length >= 0.3;
}
