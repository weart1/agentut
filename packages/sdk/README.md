# Agentut SDK for TypeScript

```ts
import { agent } from '@agentut/sdk';

agent(async (ctx) => {
  ctx.progress('Reading the inbox');
  const { messages } = await ctx.tool('mail.search', { limit: 20 });
  return ctx.ask(`Which of these messages need an answer?\n${JSON.stringify(messages)}`);
});
```

| What | How |
|-|-|
| Task and settings | `ctx.task`, `ctx.settings`, `ctx.ownInstructions`, `ctx.history` |
| Tools the user added from MCP servers | `ctx.mcpTools`, called with `ctx.tool` |
| Services of the user | `ctx.tool('mail.send', { to, subject, body })` |
| Language model | `ctx.ask(text)` or `ctx.model({ system, messages, tools })` |
| Your own server | `ctx.fetch(url)`, only for hosts in `network.allow` |
| Approval | Happens by itself. A declined action throws `ToolError` with `declined === true` |
| Progress and log | `ctx.progress(text)`, `ctx.log(message)` |

The run may be stopped while the user decides, and started again later. Finished calls return their saved results, so
ask for the same things in the same order.

`@agentut/sdk/remote` runs the same function on your own server over MCP or A2A.
