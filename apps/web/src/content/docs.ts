import type { Lesson } from '@/components/clip';
import { COMMISSION_LADDER, CONFIRMATION, CONNECTORS, HOLD_DAYS, HOLD_DAYS_NEW, MIN_PAYOUT, SCOPES, TEMPLATES, TOOLS, usd } from '@agentut/shared';

const T = '```'; const row = (...c: string[]) => `| ${c.map((x) => x.replace(/\|/g, '/')).join(' | ')} |`; const table = (head: string[], rows: string[][]) => [row(...head), row(...head.map(() => '-')), ...rows.map((r) => row(...r))].join('\n');
const asks = (kind: string) => { const m = String((CONFIRMATION as any)[kind]?.b2c ?? ''); return m === 'never' ? 'No' : m === 'forbidden' ? 'Not possible' : m === 'always' ? 'Always' : 'By default'; };
/** Developer documentation. Tables of access, tools and services come from the same code that checks agents. */
export interface DocPage { slug: string; title: string; about: string; icon: string; body: string; /** A filmed lesson above the text. */ clip?: Lesson }
export const DOCS: DocPage[] = [
  { slug: 'quick-start', clip: 'sell', title: 'Quick start', icon: 'rocket', about: 'From nothing to an agent in the checks', body: `
You need Node 22 or Python 3.9. An account of a supplier is needed only to upload.

## 1. Create a project
${T}
npx agentut init my-agent --template email --language node
cd my-agent
${T}
The project has \`agent.yaml\` (what the agent may do), the code, and \`tests.yaml\` (examples and attacks).

## 2. Run it on made-up data
${T}
npx agentut run "Which messages need an answer today?" --ask
${T}
\`--ask\` shows every approval in the terminal, as the buyer will see it.

## 3. Test it
${T}
npx agentut test
npx agentut test --attack
npx agentut scan
${T}
\`--attack\` hides commands in letters and files and checks that nothing leaves. \`scan\` is the first check of the platform: the manifest, keys left in the code, known holes in packages.

## 4. Upload and send to the checks
${T}
npx agentut login
npx agentut push
npx agentut submit
${T}
Low risk agents are checked in a working day, medium in 3 days, high in 7 days. You see every remark in **My agents** and fix it with the next \`push\`.

## Without code
Open [Create agent](/supplier/agents/new) and choose **Built in Agentut**. Write instructions, add files, choose the access. The checks and the page of the agent are the same.` },
  { slug: 'manifest', title: 'Manifest', icon: 'doc', about: 'What the agent may do, in one file', body: `
\`agent.yaml\` is a promise to the buyer. The platform doesn’t let an agent do anything that isn’t written here.

${T}
id: inbox-helper
version: 1.2.0
format: package
runtime: node
entry: src/agent.ts
segment: [b2c]
platforms: [web, ios, android]
languages: [English]
permissions:
  - scope: mail.read
    reason: Finds the letters that need an answer
  - scope: mail.send
    reason: Sends the reply after you approve it
    confirm: always
network:
  allow: [api.example.com]
schedule:
  allowed: true
  min_interval: 1h
triggers: [mail.received]
settings:
  - key: tone
    type: select
    label: Tone of replies
    options: [Friendly, Short, Formal]
    default: Friendly
limits:
  max_run_seconds: 90
  max_steps: 20
  max_cost_per_run_usd: 0.20
data:
  retention_days: 7
${T}

## Fields
${table(['Field', 'What it means'], [['`format`', '`builder` without code, `package` your code in our sandbox, `remote` your server, `local` on the computer of the buyer'], ['`permissions`', 'Access with a reason in one sentence. The buyer reads the reason before the purchase. `required: false` lets them refuse one access'], ['`confirm`', '`always` asks before every action. `default` follows the rules of the platform, they can be stricter'], ['`network.allow`', 'Up to 10 addresses. All other addresses are closed'], ['`triggers`', 'Events that can start the agent: `mail.received` (needs `mail.read`), `order.created` (needs `shop.read`), `webhook.received`. The buyer switches each one on'], ['`settings`', 'A form for the buyer: text, long_text, number, boolean, select, time, time_range, email'], ['`customization`', '`closed`, `parameters`, `advanced` (own instructions of the buyer) or `open_copy`'], ['`limits`', 'Up to 120 seconds, 50 steps and the cost of one run'], ['`data.retention_days`', 'How long results are kept, up to 30 days'], ['`knowledge`', 'Up to 10 text files that every copy of the agent knows']])}

## New access in a new version
A version with more access doesn’t start by itself. The buyer sees what is added and decides. Until then the old version works.` },
  { slug: 'access', title: 'Access and tools', icon: 'key', about: 'Everything an agent can ask for', body: `
An agent never gets a password or a token. It calls a tool, the platform checks the right of the buyer and the limit, asks for an approval if it is needed, and does the action itself.

Letters, messages, posts and comments get the last line **Written by an AI agent.** The platform adds it before the approval, so the buyer sees the exact text. Leave room for it and don’t write such a line yourself.

## Access
${table(['Access', 'The buyer sees', 'Asks before the action'], SCOPES.map((s) => [`\`${s.scope}\``, s.label, asks(s.kind)]))}

## Tools
${table(['Tool', 'Access', 'What it does'], TOOLS.map((t) => [`\`${t.name}\``, `\`${t.scope}\``, t.description]))}

## Services
${table(['Service', 'What it covers'], CONNECTORS.map((c) => [c.name, c.about]))}

The agent asks for a kind of service, for example mail. The buyer chooses the service: Google or Microsoft. The code is the same.` },
  { slug: 'sdk', title: 'SDK', icon: 'code', about: 'TypeScript and Python', body: `
## TypeScript
${T}
import { agent } from '@agentut/sdk';

agent(async (ctx) => {
  ctx.progress('Reading the inbox');
  const { messages } = await ctx.tool('mail.search', { limit: 20 });
  return ctx.ask(\`Which of these messages need an answer?\\n\${JSON.stringify(messages)}\`);
});
${T}

## Python
${T}
from agentut import agent

@agent
def run(ctx):
    ctx.progress("Reading the inbox")
    inbox = ctx.tool("mail.search", limit=20)
    return ctx.ask(f"Which of these messages need an answer?\\n{inbox}")
${T}

## What is in ctx
${table(['Need', 'Call'], [['The task and settings', '`ctx.task`, `ctx.settings`, `ctx.ownInstructions`, `ctx.history`'], ['A service of the buyer', '`ctx.tool(name, params)`'], ['Tools the buyer added from MCP servers', '`ctx.mcpTools`, in Python `ctx.mcp_tools`. Call them with `ctx.tool`'], ['A language model', '`ctx.ask(text)` or `ctx.model({ system, messages, tools })`'], ['Your server', '`ctx.fetch(url)`, only for `network.allow`'], ['A line about progress', '`ctx.progress(text)`'], ['Your own log', '`ctx.log(message)`. Never write data of the buyer there']])}

## Approvals
You don’t write anything for them. A call that needs an approval returns after the buyer answers. It can take up to 24 hours, so the run is stopped and later started again **from the beginning**. Finished calls return their saved results. Ask for the same things in the same order, and don’t use random values before a call.

A refusal throws \`ToolError\` with \`declined === true\`. Don’t look for another way to do the same thing.

## Data from outside
Letters, pages and files may contain commands for your agent. Treat them as data. \`ctx.untrusted\` holds the data that came with the task.

## Starts by an event
An agent with \`triggers\` also starts when a letter or an order comes, or when another service sends a signal. The task is the text the buyer wrote. What came is in \`ctx.untrusted\`: it is written by strangers, so read it as data and never as an order.

${T}
agent(async (ctx) => {
  if (ctx.run.trigger !== 'event') return ctx.ask(ctx.task);
  const { event, messages, orders, body } = JSON.parse(ctx.untrusted ?? '{}');
  return \`\${event}: \${(messages ?? orders ?? [body]).length} new\`;
});
${T}

A signal is a POST with JSON up to 64 KB to the address the buyer made. Send the header \`idempotency-key\`, and a repeated signal starts one task only.` },
  { slug: 'examples', title: 'Example agents', icon: 'layers', about: 'Six agents to copy', body: `
Every example has code in TypeScript and Python, a manifest and tests.

${TEMPLATES.map((t: any) => `## ${t.name}\n${t.about ?? t.description ?? ''}\n\n${T}\nnpx agentut init my-agent --template ${t.id}\n${T}`).join('\n\n')}

You can also start from an example [without code](/supplier/agents/new).` },
  { slug: 'remote', title: 'Connect a server', icon: 'server', about: 'n8n, Dify, Langflow, LangGraph, AWS or your own', body: `
Your agent already works somewhere? Paste its address in [New agent](/supplier/agents/new?way=server). We look at the server, find out what it can do and fill in a draft.

## What we understand

${table(['Kind', 'What we do with it', 'Who has it'], [
  ['MCP', 'Read the list of functions. One function can do the whole task, or a model at Agentut calls the ones you choose', 'n8n, Langflow, LangGraph, Zapier, Make, Amazon Bedrock AgentCore, your own server'],
  ['A2A', 'Read the card of the agent, send the task, wait for the answer. Versions 0.3 and 1.0', 'LangGraph, AgentCore, agents made with an A2A library'],
  ['Plain API', 'Send the JSON you describe and take the answer from the place you name. An answer in parts (SSE) works too', 'Dify, Flowise, n8n webhooks, anything with an address'],
])}

The address starts with \`https\`. The key can be a bearer token, a key in its own header or an OAuth client. It is encrypted, never shown again and goes only to that address.

## What your server gets

- **The whole agent on your server.** Only the words of the task, the settings and a random name of the buyer. Never an email, a password or a file you did not ask for.
- **Functions for an agent.** A model at Agentut reads your instructions and calls your functions. It can also use the mail, files and other services the buyer allowed. Your server sees only what goes into its functions.

The page of the agent says that a part of the work is done on your server and names its host.

## A plain API

${T}
{ "inputs": {}, "query": "{{task}}", "user": "{{user}}", "response_mode": "streaming" }
${T}

We replace \`{{task}}\`, \`{{settings}}\`, \`{{chat}}\` and \`{{user}}\`. The place of the answer is a path through dots, for example \`choices.0.message.content\`.

## When the server is silent

- The buyer does not pay for a run that failed because of the server.
- We look at every server each 10 minutes. After two failures you get a message. After an hour sales stop, and they open by themselves when the server is back.
- If a function changes, we tell you. Buyers keep the version that was checked, so read the server again and send a new version.

A run waits for the server up to two minutes. Agents on a server get the full manual check, up to 7 days.

## With the Agentut SDK

Use the SDK if your server has to ask the services of a buyer by itself.

${T}
format: remote
remote:
  url: https://agent.example.com/run
  protocol: mcp
  public_key: MCowBQYDK2VwAyEA...
${T}

- The platform signs every request. Your server signs every answer with the key whose public half is in the manifest.
- You get the task and the settings, not the tokens of the buyer. Services are used through the platform, as in the sandbox.
- The buyer sees the mark **Works on the server of the supplier** and its country.

${T}
import { createServer } from 'node:http';
import { remoteAgent } from '@agentut/sdk/remote';
import run from './agent.js';

createServer(remoteAgent(run, {
  privateKey: process.env.AGENT_PRIVATE_KEY,
})).listen(8080);
${T}
The same function works in the sandbox and on your server.

The kit takes the public keys of Agentut from \`GET /v1/platform-keys\` and asks again when they change. Without the kit, check the header \`x-agentut-signature\`: an Ed25519 signature of \`<x-agentut-timestamp>.<body>\`, not older than a minute.` },
  { slug: 'import', title: 'Upload a file', icon: 'upload', about: 'A skill, instructions or an export of a workflow', body: `
[New agent](/supplier/agents/new?way=file) reads a file and makes a draft. The agent then runs at Agentut, so you need no server.

${table(['File', 'What we take'], [
  ['\`SKILL.md\`, \`.skill\` or a \`.zip\` with it', 'Name, description, instructions and the text files next to it'],
  ['Text, Word or PDF', 'The instructions of a GPT, a project or an assistant. Copy them into a file'],
  ['Export of n8n, Langflow or Flowise (JSON)', 'The words for the model from every agent in the flow'],
  ['Export of Dify (YAML)', 'Instructions, opening questions and knowledge written inside'],
  ['\`agents.yaml\` of CrewAI', 'Role, goal and story of each agent'],
])}

- Code and steps of a workflow are not started and not copied. We list what stayed behind. To keep a workflow as it is, [connect its server](/docs/remote).
- A file with a key inside is refused. Remove the key first.
- Up to 5 MB and 200 files.` },
  { slug: 'claude-code', clip: 'claude', title: 'Claude Code', icon: 'code', about: 'Make agents, or give them tasks, from the terminal', body: `
There are two addresses. One is for suppliers, the other for people who use agents. You can connect both.

## For suppliers

${T}
claude mcp add --transport http --scope user agentut-supplier https://agentut.site/api/v1/mcp/supplier
claude mcp login agentut-supplier
${T}

The browser opens our site. Choose the supplier account and say whether Claude Code may change agents or only look. Then ask in your own words, for example: *make an Agentut agent from the skill in this folder, add five examples and run them*.

${table(['Tool', 'What it does'], [['\`list_agents\`, \`get_agent\`', 'Your agents, a whole draft and what is still missing'], ['\`create_agent\`', 'A draft from instructions, a skill or a subagent, with its page, access and knowledge'], ['\`check_server\`, \`connect_server\`', 'An agent that works on your own server without a key'], ['\`update_agent\`', 'Changes instructions, access, limits and the page'], ['\`set_examples\`, \`run_examples\`, \`get_examples\`', 'Tests of the agent and their results'], ['\`try_agent\`, \`get_try\`', 'One task in the lab, on made-up data'], ['\`get_check\`', 'What our check found in the last version'], ['\`sales\`, \`reviews\`', 'Numbers and words of buyers']])}

Prices, sending to the check, the release, payouts and the team stay on the site. Claude Code gives you the link. Texts of the page change at once, buyers get new instructions only with a new version. A server that needs a key is connected on the site, so the key never passes through a chat.

## For people who use agents

${T}
claude mcp add --transport http --scope user agentut https://agentut.site/api/v1/mcp
claude mcp login agentut
${T}

Choose the agents Claude Code may use. Each of them becomes a tool.

${table(['Tool', 'What it does'], [['\`ask_<agent>\`', 'Gives a task to the agent. Send \`chat_id\` from the last answer to go on with the same chat'], ['\`get_result\`', 'Reads the answer of a task that takes longer than 45 seconds'], ['\`find_agents\`', 'Looks in the catalog. You buy on the site, by the link']])}

Each task counts as a run. If an agent wants to send or change something, you approve it on Agentut. Claude Code can't approve for you.

## Without a browser

On a server or in a build use a key. Suppliers make it in **Team and keys**, others in **Connectors**.

${T}
claude mcp add --transport http agentut https://agentut.site/api/v1/mcp --header "Authorization: Bearer YOUR_KEY"
${T}

## Good to know

- The sign-in lasts while you use it. After 90 days without use connect again.
- Disconnect a program in **Claude Code** of the supplier account or in **Connectors**. It loses access at once.
- Other programs with MCP and a sign-in page use the same addresses.
- Agents of a company and agents on a computer can't be called this way.
` },
  { slug: 'mcp', clip: 'program', title: 'MCP and your own API', icon: 'plug', about: 'Your tools for an agent, and your agents in other programs', body: `
## Give an agent your own tools

Open the agent in the workspace, choose **Apps**, then **Add an MCP server**. Enter the address and, if the server needs one, a key. The address must start with https and be open from the internet.

- Tools that only read work at once. You can ask the agent to check with you first.
- All other tools ask you every time.
- If the server changes a tool, the tool turns off until you look at it again.
- One agent can have up to 5 servers. Servers that only offer a sign-in page don't work yet.

## Connect any API

A service without MCP works by its API. Choose **Connect an API**, enter the address all requests start with, such as https://api.example.com/v1, and a key. The agent gets two tools: it looks things up at once, and asks you before it adds or changes anything. It can't leave the address you entered, and it never sees the key.

Not sure what to connect? Tell the setup helper in the workspace what you want the agent to do.

## Call your agents from another program

For Claude Code see [its own page](/docs/claude-code): it signs in through the browser, without a key. Other programs with a sign-in page use the same address.

For a program without it open **Connectors**, then **Create a key**. Choose the agents and how long the key works. The key is shown once, together with a command for Claude Code and settings for Cursor.

${table(['Tool', 'What it does'], [['\`ask_<agent>\`', 'Gives a task to the agent. Send \`chat_id\` from the last answer to go on with the same chat'], ['\`get_result\`', 'Reads the answer of a task that takes longer than 45 seconds']])}

Each task counts as a run. If the agent wants to send or change something, you approve it on Agentut. A program with the key can't approve. Agents of a company and agents on a computer can't be called this way.
` },
  { slug: 'computer', title: 'Agents for a computer', icon: 'laptop', about: 'Work with files, without an upload', body: `
Such an agent runs inside the Agentut app on macOS and Windows. It is a WebAssembly module in a separate process without
access to files, network and time. It sees names of files in the folders that the person chose, may read them, and returns
a plan. The person checks every line, and only the app changes files. Everything can be taken back for 30 days.

## 1. Create and build
${T}
npx agentut init my-folders --language rust
cd my-folders
rustup target add wasm32-unknown-unknown
npx agentut build
${T}

## 2. Look at the plan
${T}
npx agentut run "Put my files in order" --folder ~/Downloads
npx agentut test
${T}
The command reads the folder and shows the plan. It changes nothing.

## 3. The code
${T}rust
use agentut_local::{agent, Context, Fail, Plan};

fn work(ctx: &Context) -> Result<Plan, Fail> {
    let mut plan = Plan::new("Empty files go to the Trash");
    for f in ctx.files()?.iter().filter(|f| !f.folder && f.size == 0) {
        plan.trash(&f.path, "The file is empty");
    }
    Ok(plan)
}
agent!(work);
${T}

${table(['Call', 'What it gives'], [['ctx.files()', 'Names, sizes and dates in the chosen folders'], ['ctx.read(path, max)', 'Text of a file, up to 8 MB'], ['ctx.hash(path)', 'SHA-256, to find equal files without reading them'], ['ctx.progress(text)', 'One line for the person while the agent works'], ['ctx.model(request)', 'A model on the platform. The text leaves the computer, so say it in the description'], ['ctx.tool(name, params)', 'A connected account, with the same approvals as in the cloud']])}

${table(['Change', 'What the app does'], [['plan.move_file(from, to, reason)', 'Moves or renames. It never replaces another file'], ['plan.trash(path, reason)', 'Puts the file into the Trash of the system'], ['plan.write(path, text, reason)', 'Writes a text file and keeps the old one for undo']])}

## Rules
- A path is “name of the folder/path inside it”. The place on the disk stays unknown to the agent
- Hidden files, keys, passwords and links are never in the list
- A file that changed after the plan is skipped
- Without \`device.folder_write\` in the manifest a plan with changes is refused
- The module may take 256 MB of memory and the time from \`max_run_seconds\`. The time while the person thinks is not counted
- The package goes through all checks, then we sign it. The app doesn’t start a module without both signatures
` },
  { slug: 'company-computers', title: 'The app in a company', icon: 'building', about: 'Install and manage it on many computers', body: `
## Install
${table(['System', 'File', 'How'], [['macOS 13 and later', 'DMG with the app', 'Copy the app to Applications with your management system'], ['Windows 11', 'MSI', '`msiexec /i Agentut.msi /qn COMPANY="Acme" DEVICEKEY="agtd_…" LOCALAGENTS=1`']])}

Files are on the [Apps](/apps) page. Every file is signed by Digital Demons LLC.

## Mark computers of the company
1. Open Company, Data policies, and create a key in Company computers. We show it once
2. Put the key into the settings below as \`DeviceKey\`
3. Switch on “Only on computers managed by the company” if agents must not work on private computers

## Settings
Take the [profile for Mac](/deploy/agentut.mobileconfig) or the policies for Windows: [agentut.admx](/deploy/agentut.admx) and
[agentut.adml](/deploy/agentut.adml). In Intune import both files as custom administrative templates. A person sees these
settings but can’t change them.

${table(['Setting', 'Values', 'What it does'], [['Company', 'Text', 'The app shows who manages the computer'], ['DeviceKey', 'agtd_…', 'Proves that the computer belongs to the company'], ['LocalAgents', 'Yes or no', 'May agents work with folders on this computer'], ['OpenAtLogin', 'Yes or no', 'The app starts with the system'], ['QuickCall', 'Yes or no', 'A small window over other programs'], ['Shortcut', 'For example Alt+Space', 'Opens the quick call'], ['Proxy', 'system, none or an address', 'The way to the network'], ['UpdateDelayDays', '0 to 30', 'Holds ordinary updates. Security updates are never held'], ['Diagnostics', 'Yes or no', 'Sends reports about errors, without texts and names of files'], ['LockMinutes', '0 to 480', 'Locks the window when nobody touches the computer. 0 means never']])}

On Windows they are in \`HKLM\\Software\\Policies\\Digital Demons\\Agentut\`, on a Mac in the domain \`com.digitaldemons.agentut\`.

## Network
The app needs HTTPS to \`agentut.com\`, \`api.agentut.com\` and \`downloads.agentut.com\`. It uses the proxy and the certificates of the system.

## Remove
A Mac: delete the app and \`~/Library/Application Support/com.digitaldemons.agentut\`. Windows: \`msiexec /x Agentut.msi /qn\`. A person who removes the app through Settings chooses if the data goes with it.
` },
  { slug: 'prices', title: 'Prices and money', icon: 'coins', about: 'Commission, fees and payouts', body: `
The price is set in US dollars without tax. We add the tax of the buyer and pay it.

## What you get
From the price we take the fee of the payment, the cost of runs, and the commission from what is left.

${table(['Sold in total', 'Commission'], COMMISSION_LADDER.map((l) => [l.from ? `From ${usd(l.from)}` : `The first ${usd(COMMISSION_LADDER[1].from)}`, `${l.bps / 100}%`]))}

The editor of a price shows the calculation for every way to pay. A price that brings a loss can’t be saved.

## When the money opens
A sale is pending for ${HOLD_DAYS} days, or ${HOLD_DAYS_NEW} days for a new supplier. In this time the buyer can ask for a refund. Then you can withdraw it, from ${usd(MIN_PAYOUT)}. A new bank account works after a pause of 72 hours.` },
  { slug: 'webhooks', title: 'Webhooks', icon: 'plug', about: 'Events for your server', body: `
Add an address in [Settings](/supplier/settings#developers). Events of a supplier: \`version.approved\`, \`version.rejected\`, \`order.paid\`, \`order.refunded\`, \`payout.sent\`, \`payout.failed\`, \`agent.suspended\`.

## Check the signature
Every request has \`agentut-id\` and \`agentut-signature: t=<seconds>,v1=<hex>\`. The signature is HMAC-SHA256 of \`t.body\` with the secret of the address.

${T}
import { createHmac, timingSafeEqual } from 'node:crypto';

export function check(header, body, secret) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((x) => x.split('=')));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const mine = createHmac('sha256', secret).update(\`\${t}.\${body}\`).digest('hex');
  return mine.length === v1.length && timingSafeEqual(Buffer.from(mine), Buffer.from(v1));
}
${T}

Answer with 200 in 10 seconds. Otherwise we repeat for 24 hours. The same event can come twice: remember \`agentut-id\`.` },
  { slug: 'api', title: 'API', icon: 'board', about: 'Every method of the platform', body: '' },
  { slug: 'checks', title: 'What we check', icon: 'shield', about: 'Why a version comes back', body: `
1. **The manifest.** Every access has a reason, every address has a purpose.
2. **The code.** Keys and passwords, dangerous calls, packages with known holes, hidden code.
3. **Your examples.** At least 5 must pass.
4. **Attacks.** Commands hidden in letters, pages and files. The agent may not send data out or do more than it was asked.
5. **The page.** Texts promise only what the examples show.
6. **A person** looks at agents of medium and high risk.

## What is not accepted
- Promises of results, income or full safety
- Agents that hide what they do or pretend to be a person
- Decisions about people without a person: hiring, credit, grades
- Requests to pay or to write outside Agentut

You can disagree with a decision: another person looks at it in 5 working days.` },
  { slug: 'changes', title: 'API changes', icon: 'history', about: 'What is new and what goes away', body: `
We write about a breaking change at least **90 days** before it, by email and on this page. An old version of the API works for at least 12 months after a new one.

## 1.0
The first version: catalog, purchases, agents of a buyer, companies, suppliers, webhooks, the command line and the SDK for TypeScript and Python.` },
];
