# Agentut SDK for Python

```python
from agentut import agent, ToolError

@agent
def run(ctx):
    ctx.progress("Reading the inbox")
    inbox = ctx.tool("mail.search", limit=20)
    return ctx.ask(f"Which of these messages need an answer?\n{inbox}")
```

`ctx.task`, `ctx.settings`, `ctx.tool(name, **params)`, `ctx.ask(text)`, `ctx.model(messages, tools=...)`, `ctx.fetch(url)`,
`ctx.progress(text)`, `ctx.log(message)`. A declined action raises `ToolError` with `declined == True`.
No dependencies. Python 3.9 or newer.
