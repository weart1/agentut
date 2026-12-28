# Agentut

A marketplace of AI agents: people and companies buy agents, suppliers sell them, and every agent works in a closed box and asks before it does something that matters.

One account works on the web, iPhone and iPad, Android, macOS and Windows. The seller is Digital Demons LLC, Wyoming.

## Start on one computer

Needed: Node.js 22, pnpm 10, and PostgreSQL 16 on port 5432 (user `postgres`, password `postgres`) or Docker.

```bash
pnpm install
```

```bash
pnpm dev
```

The first start takes a few minutes: it builds the packages, creates the databases and fills a demo shop.

| Address | What opens |
|-|-|
| http://localhost:3000 | The site and the cabinets of buyers, companies and suppliers |
| http://localhost:3003 | The console of employees |
| http://localhost:3002 | The status page |
| http://localhost:4000 | The API, its description is in [docs/api/openapi.json](docs/api/openapi.json) |

Sign in as `maya@demo.agentut.example`. The code appears on the screen. Other demo people are in [docs/guide/start.md](docs/guide/start.md).

Without keys of outside services the platform works with a practice bank, a practice mailbox and a practice model. Production refuses to start with them.

To show it to others on a server with a domain, next to other projects: `bash infra/server/install.sh your.domain`. It is closed with one password.

## What is where

| Folder | Contents |
|-|-|
| `apps/api` | The server: public API, console API, workers. NestJS and PostgreSQL |
| `apps/web` | The site. Next.js |
| `apps/admin` | The console of employees. Next.js |
| `apps/status` | The status page. It lives apart from everything else |
| `apps/mobile` | iPhone, iPad and Android. Expo |
| `apps/desktop` | macOS and Windows. Tauri and Rust |
| `packages/shared` | Rules used everywhere: manifest, money, rights, taxes, risk |
| `packages/ui` | The design system |
| `packages/sdk`, `packages/sdk-python`, `packages/sdk-rust` | Kits for suppliers |
| `packages/cli` | The `agentut` command for suppliers |
| `infra` | Containers, the sandbox, Terraform, alarms and dashboards |
| `scripts` | Start, release, rollout, recovery drill, checks |
| `tests` | Browser tests, load tests, tests of the scripts |
| `docs` | Architecture, decisions, runbooks, handover. In Russian |

## Checks

```bash
pnpm test
```

```bash
pnpm build && DEMO_DAYS=40 pnpm db:seed && node scripts/stand.mjs -- pnpm --filter @agentut/e2e exec playwright test --project=pages --project=paths --trace off
```

What each kind of test covers and the latest results: [docs/testing.md](docs/testing.md).

## Before the launch

The code alone is not a launch. Accounts, keys, legal review, a penetration test and store publication belong to the company. The list with owners is in [docs/handover.md](docs/handover.md).
