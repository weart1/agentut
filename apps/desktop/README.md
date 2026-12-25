# Agentut for macOS and Windows

| Part | What is in it |
|-|-|
| `core` | All rules in Rust, without a window: sign-in, folders, plans, undo, local agents, updates, policies. It has its own tests |
| `src-tauri` | What only the system can do: windows, tray, shortcut, Keychain or DPAPI with TPM, Touch ID or Windows Hello, own signature, installation of updates |
| `ui` | Screens D-01 to D-10 in React on the shared design system. A page never sees a token |
| `preview` | A server with the same core and a fake system. Browser tests work with it |
| `agents` | Folder Keeper, the sample agent for a computer |
| `scripts/sign.mjs` | Keys and signatures of releases |

## Work on it

```bash
pnpm --filter @agentut/desktop build
```

```bash
cd apps/desktop && cargo test && cargo build -p agentut-preview
```

```bash
cd tests/e2e && npx playwright test --project=desktop --trace off
```

The real window: `npx tauri dev`. A debug build takes `AGENTUT_API`, `AGENTUT_SITE`, `AGENTUT_DATA` and
`AGENTUT_KEYS_IN_MEMORY` from the environment. A release build ignores them and has its addresses inside.

## Release

The build machine sets these variables. Without `AGENTUT_TEAM_ID` a release build does not check its own signature, and
without `AGENTUT_UPDATE_KEY` it does not look for updates, so CI refuses to publish such a build.

| Variable | Meaning |
|-|-|
| `AGENTUT_API_URL`, `AGENTUT_SITE_URL`, `AGENTUT_UPDATE_URL` | Addresses inside the build |
| `AGENTUT_TEAM_ID` | Apple team. Switches the check of the own signature on, on Windows too |
| `AGENTUT_UPDATE_KEY` | Public key of updates, from `node scripts/sign.mjs key` |
| `AGENTUT_BUILD_KEY`, `AGENTUT_RELEASE_KEY` | Public keys that sign packages of agents, see `core/src/signature.rs` |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH` | Developer ID and notarization, read by Tauri |
| `AZURE_*` | Trusted Signing for Windows, see `.github/workflows/desktop.yml` |

`node scripts/sign.mjs feed <folder> --version 1.1.0 --notes "First.|Second." --url https://downloads.agentut.com/desktop/1.1.0`
signs every file and makes `feed.json`. The site shows downloads from the same file (`DESKTOP_FEED_URL`).

## How an update works

1. Every six hours the app takes `feed.json` and its signature. An older version, a wrong signature or a wrong size stops everything (APP-6).
2. Before the installation the app copies itself. The copy stays as a watcher.
3. The watcher installs the new version and starts it. The version counts as working after its first picture.
4. After two failed starts the watcher puts the copy back and never offers this version again.
5. A security update can wait 24 hours. A company can hold only ordinary updates, up to 30 days.

On macOS the app replaces its bundle, so the person who installed it needs the right to write into Applications. On
Windows the installer asks for the rights of an administrator, and the app returns files only after it checks their
signature again in a place that a common user can't change.

## Walls around a local agent

A module has one import, `agentut.request`. It works in a separate process that closes itself from files and network
before it reads the first byte of the module: `sandbox_init` on macOS, AppContainer with a job on Windows, landlock on
Linux. Memory is limited to 256 MB, instructions are counted. The app opens files itself, step by step from the handle of
the chosen folder, and never follows links (APP-5).

## Managed computers

`core/src/policy.rs` reads the profile of macOS and the policies of Windows. Templates for administrators are in
`apps/web/public/deploy`, the guide is on the site: `/docs/company-computers`.
