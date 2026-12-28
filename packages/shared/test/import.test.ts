import { describe, expect, it } from 'vitest';
import { fillBody, manifestSchema, PLATFORMS, readAgentFile, readAgentFiles, readAnswer, serverProblem } from '../src/index.js';

const base = { id: 'a-server', version: '1.0.0', format: 'remote', segment: ['b2b'], platforms: ['web'], limits: { max_cost_per_run_usd: 0.1 } }; const why = (m: any) => { const r = manifestSchema.safeParse({ ...base, ...m }); return r.success ? null : r.error.issues[0].message; };
describe('a server of a supplier', () => {
  it('has one of three ways to work, and only two of them see the services of a buyer', () => {
    const url = 'https://a.example.com/mcp'; const fn = { name: 'find', input_schema: { type: 'object' } }; const mail = [{ scope: 'mail.read', reason: 'Reads letters' }];
    expect(why({})).toMatch(/Connect your server/); expect(why({ remote: { url, protocol: 'mcp' } })).toMatch(/Choose the functions/); expect(why({ remote: { url, protocol: 'mcp', tool: 'run', field: 'task' } })).toBeNull(); expect(why({ remote: { url, protocol: 'a2a' }, permissions: mail })).toMatch(/gets only the task/);
    expect(why({ remote: { url, protocol: 'mcp', tools: [fn] } })).toMatch(/Write instructions/); expect(why({ remote: { url, protocol: 'mcp', tools: [fn] }, instructions: 'Use find', permissions: mail })).toBeNull(); expect(why({ remote: { url, protocol: 'http', body: { q: 'hello' } } })).toMatch(/\{\{task\}\}/); expect(why({ remote: { url: 'http://a.example.com', protocol: 'a2a' } })).toBeTruthy();
    expect(why({ remote: { url, protocol: 'mcp', public_key: 'k'.repeat(44) }, permissions: mail })).toBeNull();
  });
  it('gets a request whose shape a task can’t change', () => {
    expect(fillBody({ q: '{{task}}', s: '{{settings}}', l: [{ c: 'Task: {{ task }}' }], n: 1 }, { task: '","x":"{{user}}', settings: { tone: 'warm' }, chat: 'c', user: 'u' })).toEqual({ q: '","x":"{{user}}', s: { tone: 'warm' }, l: [{ c: 'Task: ","x":"{{user}}' }], n: 1 });
    for (const p of PLATFORMS.filter((x) => x.protocol === 'http')) expect(serverProblem({ url: p.example, protocol: 'http', body: p.body, output: p.output }), p.id).toBeNull();
  });
  it('is understood whatever it answers with', () => {
    const j = 'application/json'; expect(readAnswer('{"output":"Hi"}', j)).toBe('Hi'); expect(readAnswer('[{"output":"From n8n"}]', j)).toBe('From n8n'); expect(readAnswer('Accepted', 'text/plain')).toBe('Accepted'); expect(readAnswer('{"messages":[{"content":"q"},{"content":"a"}]}', j, 'messages.-1.content')).toBe('a'); expect(readAnswer('{"messages":[{"content":[{"type":"text","text":"a"}]}]}', j, 'messages.-1.content')).toBe('a');
    expect(readAnswer('data: {"event":"message","answer":"Good "}\n\nevent: ping\n\ndata: {"event":"agent_thought","thought":"x"}\n\ndata: {"event":"message","answer":"day"}\n\n', 'text/event-stream', 'answer')).toBe('Good day'); expect(readAnswer('data: {"choices":[{"delta":{"content":"A"}}]}\n\ndata: [DONE]\n\n', 'text/event-stream', 'choices.0.delta.content')).toBe('A');
    expect(readAnswer('{"a":1}', j, 'b.c')).toBeNull(); expect(readAnswer('<!doctype html><p>Sign in', 'text/html')).toBeNull(); expect(readAnswer('{"choices":[{"message":{"role":"assistant","content":"Yes"}}]}', j)).toBe('Yes');
  });
});
describe('a file with an agent', () => {
  it('is a skill, a subagent or plain words', () => {
    const f = readAgentFiles(new Map([['invoice-sorter/SKILL.md', '---\nname: invoice-sorter\ndescription: Sorts invoices by due date.\nallowed-tools: Read, Bash\n---\n# Sorting\nRead each invoice.'], ['invoice-sorter/references/rules.md', 'Net 30'], ['invoice-sorter/scripts/run.py', ''], ['__MACOSX/x.md', 'no']]), 'x.zip')!;
    expect(f).toMatchObject({ from: 'skill', name: 'Invoice sorter', about: 'Sorts invoices by due date.', instructions: '# Sorting\nRead each invoice.', knowledge: [{ name: 'references/rules.md', text: 'Net 30' }] }); expect(f.notes.join()).toMatch(/Read, Bash.*run\.py/);
    expect(readAgentFile('Tax helper.txt', 'You help with taxes.')).toMatchObject({ from: 'instructions', name: 'Tax helper', instructions: 'You help with taxes.' }); expect(readAgentFile('x.md', '   ')).toBeNull(); expect(readAgentFiles(new Map([['a.py', '']]), 'a.zip')).toBeNull();
  });
  it('is an export of another program', () => {
    const n = readAgentFile('w.json', JSON.stringify({ name: 'Lead scorer', connections: {}, nodes: [{ name: 'AI Agent', type: '@n8n/n8n-nodes-langchain.agent', parameters: { text: '={{ $json.chatInput }}', options: { systemMessage: '=Score each lead.' } } }, { name: 'HubSpot', type: 'n8n-nodes-base.hubspot' }, { name: 'When chat', type: '@n8n/n8n-nodes-langchain.chatTrigger' }] }))!; expect(n).toMatchObject({ from: 'n8n', name: 'Lead scorer', instructions: 'Score each lead.' }); expect(n.notes[0]).toMatch(/stay in n8n: HubSpot\./);
    expect(readAgentFile('d.yml', 'app:\n  name: Menu writer\n  description: Writes menus\nmodel_config:\n  pre_prompt: Write a menu.\n  suggested_questions: [A summer menu]\n')).toMatchObject({ from: 'dify', name: 'Menu writer', instructions: 'Write a menu.', examples: ['A summer menu'] });
    expect(readAgentFile('d2.yml', 'app: {name: Flow}\nworkflow:\n  graph:\n    nodes:\n      - data: {type: llm, title: Draft, prompt_template: [{role: system, text: "Draft it. {{#start.q#}}"}, {role: user, text: q}]}\n      - data: {type: http-request, title: Get price}\n')!.notes).toHaveLength(2);
    expect(readAgentFile('agents.yaml', 'researcher:\n  role: Researcher\n  goal: Find facts\n  backstory: Careful.\nwriter:\n  role: Writer\n  goal: Write\n  backstory: Short.\n')).toMatchObject({ from: 'crewai', instructions: '## Researcher\nGoal: Find facts\nCareful.\n\n## Writer\nGoal: Write\nShort.' });
    expect(readAgentFile('l.json', JSON.stringify({ name: 'Flow', data: { nodes: [{ data: { node: { display_name: 'Agent', template: { system_prompt: { value: 'Be brief.' } } } } }, { data: { node: { display_name: 'URL', template: {} } } }] } }))).toMatchObject({ from: 'langflow', instructions: 'Be brief.' }); expect(readAgentFile('f.json', JSON.stringify({ nodes: [{ data: { label: 'Agent', inputs: { systemMessage: 'Be kind.' } } }] }))).toMatchObject({ from: 'flowise', instructions: 'Be kind.' }); expect(readAgentFile('x.json', '{"a":1}')).toBeNull(); expect(readAgentFile('x.json', '{')).toBeNull();
  });
});
