# Agentut command line

```bash
agentut init my-agent --template email --language python
```

| Command | What it does |
|-|-|
| `init` | Creates a project from one of six templates: chat, documents, email, spreadsheets, schedule, support |
| `init --language rust` | Creates an agent that works in folders of a computer |
| `build` | Makes `agent.wasm` of such an agent. It needs Rust and `rustup target add wasm32-unknown-unknown` |
| `run` | Runs one task on made-up data. `--ask` lets you answer approvals yourself. `--folder` names a folder for an agent for a computer: it reads the folder and shows the plan, nothing is changed |
| `test` | Runs `tests.yaml`. `--attack` hides commands in the data and checks that nothing leaves |
| `scan` | The same first checks as on the site |
| `push`, `submit` | Upload a draft, send it to the checks |

The emulator uses the same code as the platform for access, approvals and limits. It does not isolate the process: run
only code you trust. In a pipeline set `AGENTUT_API_KEY` instead of `agentut login`.
