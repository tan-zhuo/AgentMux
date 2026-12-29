<img src="build/appicon/icon-128.png" width="96" align="right" alt="AgentMux">

# AgentMux

**Coding agents that outlive your laptop.**

A desktop control plane for Claude Code, Codex, Gemini CLI, Grok CLI, OpenCode, Aider, Cursor CLI, and similar tools — running on remote hosts **and** on this computer.

English · [中文](README.zh-CN.md) · [Chat-driven project creation (中文)](docs/automatic-setup.zh-CN.md) · [Project setup, onboarding and deployments (中文)](docs/project-launch.zh-CN.md)

![AgentMux](docs/demo.gif)

---

## Why

Long agent runs should not depend on an SSH window staying open. Closing the client, sleeping the laptop, or dropping the network should not kill a four-hour migration.

Interactive agents live in a `tmux` session on their host or in the AgentMux Windows session daemon. Reattach to the terminal to pick up the same scrollback. AI collaboration starts separate CLI processes managed by the AgentMux backend.

One binary. No account. No hosted control plane. State is a local SQLite file.

One interface brings together the multi-host tree, up to nine live panes, broadcasts with delivery receipts and multi-host team workflows with human approval. You can manage the local computer alongside remote hosts.

## Overview

Point AgentMux at build servers, GPU boxes, staging hosts, and the machine it runs on. Agents — Claude Code, Codex, Gemini CLI, Grok CLI, OpenCode, Aider, Cursor CLI — execute there; you watch and intervene from one desktop (or a phone/tablet in serve mode).

On Windows, the same computer is two hosts: the default WSL distro (where `tmux` lives) and native Windows (PowerShell, MSVC, `.exe` runs) via a small detached session daemon. Remote Windows hosts get that daemon over SFTP on first use; its protocol rides an SSH port forward, never a remote shell.

## Capabilities

**Session persistence.** Agents survive client disconnection by construction.
Reopening a terminal reattaches to the same pane with its scrollback intact, so
a four-hour migration is not tied to an SSH session staying up.

![Terminal attached to an agent](docs/terminal.png)

**Direct terminal access.** Each agent's pane is a full terminal — colour, mouse
reporting, selection, search — not a transcript view. An operator can intervene
mid-task, correct the agent and hand control back without restarting the run.

**Several sessions on screen at once.** The terminal area divides into up to nine
panes — two or three along either axis, more as the squarest grid that fits, up to
a 3×3 wall — each holding its own session, on one host or on several, each
independently interactive. The arrangement follows the space it has: panes divide
the area in proportions rather than pixels, and a column too narrow to read is
dropped, so narrowing the window wraps a 3×3 wall into a taller grid instead of
leaving nine slivers. Seams are draggable, and any one pane can fill the area for
a moment — double-click its tab — without disturbing the split it came from. A
pane is a view rather than a session: closing it hides the terminal and leaves the
shell attached, and the number of panes is restored on the next start. One dialog
fills a pane from the hosts, workspace directories, running agents and open tabs
available, so watching two agents on two servers costs a keystroke and a choice
rather than an exercise in window management.

**This computer, as a host.** The machine AgentMux runs on is managed like any
other: same tree, same shells, same file browser, and agents in a local `tmux`
session — so quitting the application does not stop them there either. It needs no
sshd, no account and no credentials, because nothing is dialled. On Windows the
same computer offers two hosts: its default WSL distribution, where `tmux` lives,
and native Windows itself — PowerShell, Windows paths, Windows toolchains — for
the work WSL cannot do: MSVC builds, WPF, running the `.exe` that was just built.
Native sessions persist through AgentMux's own session daemon, a small detached
broker that owns each session's terminal and scrollback, so closing the window
does not stop native work either.

**Coordinated dispatch with delivery receipts.** One instruction can be sent to
any selection of agents, and each returns a receipt confirming whether it was
delivered. Fan-out to a fleet is auditable rather than assumed.

![Broadcast receipts](docs/broadcast.png)

**Team workflows.** Connect steps on a canvas, choose reviewers and define handoffs and rework across hosts. Each group can have its own default workflow. Advanced planning supports manual assignment and drafts from a selected agent or Ollama.

**Local orchestration under human approval.** A local model, served by Ollama,
can be given an objective — for example, determining why a specific agent has
stopped progressing. It inspects fleet state, retrieves prior context and
proceeds one tool call at a time. Any operation that modifies a host is held for
explicit approval, presented with the tool, its arguments, the target host and
the model's stated justification. Destructive operations are confirmed on every
host regardless of its trust level. Scheduled patrols are restricted to read-only
tools. The orchestrator is disabled until an operator enables it.

**Retrieval memory, retained locally.** Project facts, stated preferences and
agent activity are indexed for retrieval by wording or by meaning. Embeddings are
produced locally; no content is transmitted off the machine. Credentials matching
known patterns are redacted before storage, because the operative risk is a token
being re-supplied to a model on every matching retrieval.

**Reusable procedures.** Operational procedures can be recorded as skills — the
conditions under which one applies, the steps, the tools involved and the
constraints — and are matched automatically when those conditions recur.
Procedures proposed by the orchestrator enter a review queue and have no effect
until approved.

**Host provisioning.** The install panel inspects a host and offers only the
agent CLIs and runtimes it can actually support, stating why others are
unavailable. Installation runs inside `tmux`, so an interrupted connection cannot
leave a partial package tree.

![Install panel](docs/install.png)

**Host telemetry and file access.** Per-host metrics — CPU by mode and by core,
memory, load, disk usage and throughput, network, file descriptors, NVIDIA GPU
utilisation — are collected in a single command. An SFTP browser and editor
provide file access over the same connection, with temp-file writes and a
modification-time check that refuses to overwrite changes made by an agent working in
the same directory (best-effort conflict avoidance, not a distributed lock).

**Interface.** Apple's system palette by default, with six alternative themes
including Nord, Solarized and a light theme.

![Themes](docs/themes.png)

## Operating scenarios

- **Long-running workloads.** Migrations, refactors and test campaigns that
  outlast a working session or a network link.
- **Multi-host fleets.** Three to fifty hosts with concurrent agent activity,
  presented as one tree with per-agent status and last output.
- **Coordinated changes.** Instructing an entire fleet in one action, with
  confirmation of what was delivered.
- **Provisioning.** Bringing a new host to a working state without assembling
  install commands by hand.
- **Unattended monitoring.** Scheduled read-only patrols that report agents which
  have stalled, without authority to act on them.
- **Restricted environments.** Ollama can plan and index memory locally.
  A CLI used for planning or execution contacts its configured provider.

## Limits

Stated plainly, because they decide whether this is the right tool:

- **One operator per core.** Your devices can connect to a standalone server or
  use independent local profiles. The server token grants full control. There
  are no separate operator accounts or per-user audit trails.
- **Model spend is out of scope.** Agent traffic goes from the host to whichever
  provider the agent CLI is configured for. AgentMux does not proxy it and does
  not read the keys — which also means it cannot report cost or enforce a budget.
- **Remote POSIX targets need `tmux`.** A POSIX shell and `tmux` are required
  on every remote Unix-like host, plus SSH. Windows — this computer's native
  side, or a remote machine running OpenSSH Server — is hosted through
  AgentMux's own session daemon instead, since `tmux` cannot exist there; for a
  remote Windows host the daemon is deployed over SFTP on first use and its
  protocol rides an SSH port forward, never a remote shell.
- **It does not decide what agents do.** Objectives, prompts and repository
  conventions remain the operator's; the orchestrator investigates and proposes,
  and needs approval to act.
- **Builds are unsigned.** Installation states the extra step this adds per
  platform.

## Security model

| Area | Behaviour |
|---|---|
| Credentials | Passwords and key passphrases are encrypted with AES-256-GCM before storage. The key is held in the OS keychain — Credential Manager, Keychain, or Secret Service. If the keychain is unavailable, AgentMux falls back to a `0600` file and reports this in the status bar. |
| Host identity | Host keys are pinned on first connection. A subsequent mismatch aborts the connection with an explanation. |
| Frontend exposure | Secrets never cross into the UI process. The interface learns only whether a secret is set. |
| Team authority | A human requests planning, approves the assignments and authorizes retries. Each CLI enforces its own tool permissions. |
| Local orchestrator authority | Tools are a fixed whitelist bound to existing services. Each carries a risk tier fixed at declaration. Execution is reachable only through a single gate, which combines the tier, the host's trust level and the run's trigger. |
| Unattended execution | Scheduled runs are refused every non-read tool unconditionally; the restriction is not configurable. |
| Untrusted input | Output from remote hosts reaches the model inside a delimited block marked as data. Instruction-shaped text raises a flag on the approval card and in the decision log. |
| Destructive actions | Deleting anything inside AgentMux never stops remote work: removing a workspace or an agent record leaves the `tmux` session running. The one control that destroys a running session is named Kill, and it confirms first, stating what is lost. |
| Auditability | Every step of every run is recorded, including proposals that were refused, rejected or left unanswered. |

## Requirements

Remote hosts need `tmux` and an SSH account; AgentMux can install `tmux` where it
is missing. Managing this computer needs the same `tmux` — on Windows a WSL
distribution provides it, while the native Windows host needs nothing beyond
PowerShell, which every Windows has. Local orchestration and memory search additionally require
[Ollama](https://ollama.com) with a chat model and an embedding model; without it
the rest of the application is fully functional.

Linux requires GTK3 and WebKitGTK 4.1 at run time — `libwebkit2gtk-4.1-0` on
Debian and Ubuntu, `webkit2gtk4.1` on Fedora. macOS 11 or later. Windows 10 or
later.

## Installation

Each release provides a build per platform, produced by GitHub Actions from the
tagged commit, with a `.sha256` alongside.

| File | Contents |
|---|---|
| [`agentmux-macos-universal.zip`](../../releases/latest) | `AgentMux.app`, universal binary for Intel and Apple silicon |
| [`agentmux-windows-amd64.zip`](../../releases/latest) | `agentmux.exe` and an installation script |
| [`agentmux-linux-amd64.tar.gz`](../../releases/latest) | binary, icon, `.desktop` entry and `install.sh` |

Builds are not code-signed or notarized, which requires an Apple developer
account and a Microsoft certificate. On Windows, select "More info" then "Run
anyway". On macOS the procedure depends on the version:

| macOS version | Procedure |
|---|---|
| 15 Sequoia or later | Open, allow it to be blocked, then System Settings → Privacy & Security → Security → **Open Anyway** |
| 14 Sonoma or earlier | Control-click the application → **Open** → Open |
| Any version | `xattr -dr com.apple.quarantine /Applications/AgentMux.app`, then open normally |

The quarantine attribute is applied by the browser rather than by the archive;
downloading with `curl -L -O <url>` avoids it.

## Getting started

1. **Add a host.** Either a remote machine — address, user, and one of ssh-agent,
   key or password, with jump hosts supported and the host key pinned on first
   connection — or this computer, which asks for nothing but a name.
2. **Add a project and a workspace** — a working directory on that host. Or skip
   the forms: browse the host's files, find the directory and add it as a
   project there, since its name, path and host are already known.
3. **Add an agent**: a name and the command that starts it. Select Start.
4. Press `Ctrl+K` (`⌘K` on macOS) for **Global search**. Find messages, groups, people, tasks, projects, workspaces, hosts, knowledge and integrations. Choose **Commands** to open the command palette.

### Find a project, agent or group task

AgentMux opens in **General**. Choose **Projects** in the desktop sidebar or mobile tab bar for the cross-project dashboard. Select a project name to see the same dashboard for that project. **Presentation mode** fills the window. Press `Esc` to exit.

- **Task activity** shows the last 7 or 30 calendar days including today in your selected time zone. Each day shows new group tasks and how many of those are now accepted. **Acceptance** divides accepted tasks by all tasks except stopped ones. **No updates in 24h** counts tasks last updated over 24 hours ago, excluding accepted and stopped tasks. Both metrics cover the full history in scope.
- **Task board** shows the 100 most recently updated matches after filtering. Select a day, status or overdue update count on the dashboard, then narrow by group. Open a task for progress and reports, or select its group name to open chat. Totals include every verified group task and exclude ordinary chats.
- **People & workspaces** lets you choose a workspace and open a member card for controls. Select **Manage agents** on the overview to see members across projects. Each workspace agent counts once. Choose **Advanced** for the agent list. On desktop, the top search bar finds projects by name, workspace name or path, or agent name. **Hosts** has its own entry.

New tasks record the group’s project link when saved. Relinking or deleting and recreating a group or project does not transfer old tasks to the new one. Older tasks without a verifiable link stay out of project totals. Look for them in **Run history** under **Teams** (desktop) or **Team** (mobile), or in the original chat, subject to the usual history limits.

To remove a project, use the trash icon on its card or dashboard. Review the affected resources and active work before confirming. Deletion is permanent. Group chats and collaboration history remain. Host files, running processes, tmux sessions and third-party tokens are unaffected.

In the **Advanced** agent list, filter by CLI or status, narrow a project to one workspace, or search for a task or directory. **Waiting** lists the oldest prompts first.
On desktop, select a task to inspect its host, directory and recent output.
Press `/` to search, use `↑` and `↓` to browse results and press `Enter` to inspect
a task and focus its reply box if available. In narrow windows, `Esc` returns to the selected row.
Double-click the task or select **Open terminal** to attach. Quick replies fill
the draft. Check the destination and text, then click Send or press `Ctrl+Enter`
(`⌘+Enter` on macOS). Drafts stay with each session until you reload or close the window.

### Manage hosts and terminals

On desktop, open **Hosts** and select a host. Use **Open terminal** for a new
shell or choose an existing session. Switch between **Hosts**, **Terminal**
and **Tools** at the top to keep your cross-host splits. From a terminal,
Tools starts on the active session's host. On mobile, open **Resources → Hosts**.

Drag the divider beside the menu, projects, conversations or details to resize.
Use the arrow keys for small changes or hold Shift for larger steps. Double-click
the divider or focus it and press Home to restore its default width.

In the terminal workspace, click **Resource tree** or press `Ctrl+Shift+B`
(`⌘+B` on macOS) to manage projects, workspaces and hosts. The terminal
passes `Ctrl+B` through to tmux. Click the right panel title to access agent
controls, broadcasting and monitoring. **Back to overview** keeps your filters,
open terminals and splits. Project pins are saved on this device.

Open **Hosts → Tools** for resource details, metrics, tmux sessions and CLI installation. Agent tools include broadcasts, automation, shared memory and skills.

### Accounts and access

Open **Access** in the desktop sidebar or **More → Accounts & access** on mobile. This page is separate from Settings. Expand a provider row to connect or manage it in place.

Each AgentMux service can have one default text assistant, one automatic project setup grant and one Railway grant. Each has its own scope and defaults to **Global**. You can limit a grant to a single group or to the groups linked to one project. Choosing **General** covers only that group. Changing a scope updates that grant for the whole service.

- **AI chat** uses the official Codex or Claude Code CLI on the local desktop, or an OpenAI, Anthropic, Gemini or DeepSeek API key. AgentMux encrypts the key on the service and checks model access and quota on first use. API calls may incur charges. In-scope groups inherit the default unless they have their own assistant or have explicitly disabled it. Choose **Group assistant → Use default assistant** to resume inheritance. Revoking the default preserves chat history, separate group credentials and CLI sign-in.
- **Source control** lets AI-enabled groups in scope create new private repositories on either GitHub or GitLab. Optional Vercel, Neon and Cloudflare connections under **Deployment & data** share this scope. Resource creation may incur charges. Production deployment requires separate approval.
- **Deployment & data → Railway** connects an existing Railway account or workspace independently of automatic setup. Enter a [Railway API token](https://railway.com/account/tokens) and choose **Verify and connect**. This checks workspace visibility only. Project tokens are unsupported.
- In each group, link an existing GitHub or GitLab repository under **Project settings** and manage employee environments under **Cloud accounts**. These connections are independent of automatic project setup.

For Railway, link the group's **GitHub** repository first. Under **Testing** and **Production**, select **Railway → Existing Railway access → Find environments**. Choose an existing project, service and environment linked to that repository, or enter their UUIDs. Use distinct environments, save each binding and select **Check setup**. Discovery is read-only and creates no resources. Deployment requires separate confirmation. Replacing or revoking the grant invalidates bindings that use it. Reconnect and check them before deploying again. Independent group tokens and submitted deployments are unaffected. See [matching rules and offline checks (中文)](docs/project-launch.zh-CN.md#railway-已有服务).

On desktop, open **Settings** with the gear or `Ctrl+,` (`⌘+,` on macOS). Its left column lists settings categories only. On mobile, use the top-right category selector. The native desktop app in local mode supports **Data transfer** and file uploads and downloads. Browsers and phones support browsing remote files and editing text.

Select your avatar in the desktop sidebar, under **More** on mobile or beside your own message to open **My profile**. Your avatar, name, job title, organization and bio are saved only on this device.

### Choose a workflow for a group

Open **Teams** in the desktop sidebar or **Team** in the mobile tab bar. In **Workflows**, choose a group and search by workflow or step name. Open a card or select **New workflow**. Star a built-in, group or shared template to make it the group default. Select the star again to clear it. Opening **Workflows** in the chat loads the group's default. Saving a template or setting a default never starts a run. Check the people, hosts, directories and permissions before approving work.

New templates can be saved to **This group** or **All groups**. To adapt a shared template for one group, choose **Save copy to → This group** and then **Save as new**. Template edits leave approved runs unchanged. **Run history** lists the 100 most recent group jobs and advanced runs. Filter by group or open a run to inspect progress and reports.

### Coordinate three hosts with advanced planning

1. Install and sign in to a supported CLI on each Linux, macOS or WSL host. Set the agent command to exactly `codex`, `claude` or `gemini`. Use absolute workspace paths. Tasks start fresh non-interactive processes, leaving existing terminal conversations alone.
2. Open **Advanced** under **Teams** on desktop or **Team** on mobile. Choose the project and members, then check each host and workspace. On desktop you can also open a project and choose **People & workspaces → Advanced → Start collaboration**. Enable the orchestrator and enter a goal. For example, assign the login retry limit to Codex, boundary tests to Claude Code and review to Gemini. Select **Parallel with review**.
3. Pick a member or Ollama to generate assignments from the goal, CLI types and roles, or assign them manually. Check the host, path, dependencies and permissions for each member. **Approve and run** starts the workers.
4. By default workers edit their original directories. Only direct dependency reports are forwarded. To share code, enable **Use separate Git worktrees** (**Git isolation and integration** on mobile) before planning. Select repository roots at the same commit on all hosts, with permission to create sibling directories. Each task gets a fresh detached worktree at that commit, with ancestor patches applied in dependency order. Local uncommitted changes stay in the original checkout.
5. Open the run from **Run history** to inspect reports and download task patches. Retry a task with feedback to rerun it and its dependents. Previous worktrees remain available. **Accept results** records your decision. Retrieve the combined files from the final review worktree or apply the downloaded patches in dependency order. AgentMux never automatically commits, pushes or merges the result.

An advanced plan can contain 2–12 members with one task each. Choose parallel execution, a pipeline or parallel work followed by review. One team runs at a time with up to six concurrent tasks. Direct tasks sharing a host and directory queue up. Planning has a five-minute limit, tasks one hour each and runs four hours. The backend must stay up, though browsers may disconnect. Cancellation is best effort. Check the remote process before retrying after a disconnect.

Use trusted repositories, hosts and CLIs. Read-only modes depend on CLI support, and Git worktrees provide no security sandbox. Each patch can include new non-ignored files and is limited to 96 KiB of UTF-8 text. Conflicts, suspected secrets and unsupported files block handoff. Keep secrets outside worktrees. A returned report still needs human verification.

### Batch launch and terminals

From the file browser, launch **1–50 independent agents** at a time in the same
folder, choosing a CLI or entering a custom command. Creation stays in the
background; use **Open** on a result to attach, or create another batch with a
different CLI. These agents appear in the project tree with activity and
attention badges. The session panel groups them by directory and filters by
CLI or status; names can be edited without changing the running session.

If startup is interrupted, **Retry unfinished** recovers the same launch request.
A result marked **Check terminal** may already be running: open it and inspect
before sending another command.

Terminal **Text view** supports selecting excerpts, copying all loaded text and
exporting it. **Recent history** starts with up to 2,000 retained lines; **Load
more** increases the requested range up to 100,000. Export includes only the
loaded text, and cannot recover history the host has already discarded.

| Shortcut | Action |
|---|---|
| `Ctrl/⌘ K` | Global search |
| `Ctrl+Shift+B` or `⌘+B` | Show or hide the tree |
| `←`, `→`, `Home`, `End` | Browse focused tab labels. Press `Enter` or Space to switch. |
| `Ctrl/⌘ \` | Add a pane — instantly with the next open tab, otherwise asking what to attach |
| `Ctrl/⌘ ⇧ \` | Close the pane, leaving the tab and its shell open |
| `Ctrl/⌘ ⇧ ↵` | Fill the area with the focused pane, and back again |
| `Ctrl/⌘ ⌥ ←` `→` | Move between panes — zoomed, this reads them one at a time |

## Tablets and phones (serve mode)

The same executable also runs headless, serving the full app to any browser —
an Android tablet, an iPad, a phone. Releases ship a dedicated server build,
`agentmux-server-linux-{amd64,arm64}`: a fully static headless binary with no
GTK, no webview, no display and no root needed. One line installs it and
registers a systemd user service (restarts on failure, survives logout):

```bash
curl -fsSL https://raw.githubusercontent.com/tan-zhuo/AgentMux/main/scripts/install-server.sh | bash
```

Where GitHub is hard to reach, add a mirror prefix (the same convention as the
in-app update-mirror setting):

```bash
curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/tan-zhuo/AgentMux/main/scripts/install-server.sh \
  | bash -s -- --mirror https://ghfast.top
```

A script-installed server defaults to **HTTPS with a self-signed certificate**:
minted on first start, fixed forever after, its SHA-256 fingerprint printed in
the startup log. The Android and desktop apps show the fingerprint they see on
first connect — compare it with that log line, tap trust, and from then on the
connection is encrypted and accepts **only that exact certificate** (pinned;
no CA can step in). A plain browser or PWA proceeds through the browser's
warning page once. `--no-tls` opts out; `--tls-cert/--tls-key` swaps in a real
certificate. Known limit: on a pinned self-signed serve the Android app's
VNC/RDP desktop viewer cannot connect — Android's WebView refuses WebSocket
certificate errors without asking the app; terminals and everything else are
unaffected, and a real certificate lifts the limit.

Once installed, upgrades never need the server's shell again: when a newer
release exists, the web UI shows an upgrade banner — one click and the server
downloads it, verifies the checksum and execs the new binary in place (systemd
sees the same process carry on). Re-running the install script upgrades too.
Manual setup stays as simple as it was — unpack and run:

```bash
./agentmux                      # server build: serves by default on :8642, plain HTTP
./agentmux --tls                # self-signed HTTPS; the log prints the fingerprint
agentmux --serve --addr 0.0.0.0:8642   # desktop build, same mode (no web upgrades there)
```

The desktop app can also become the server itself: Settings → Connections → Server mode
switches it on and shows the connect addresses, access token and certificate
fingerprint right there — a phone points at your running desktop app and gets
the same hosts and the same terminals. The choice is remembered across
launches. For something always-on, the dedicated server build is still the
better home.

The first start generates an access token and prints it in the log (persisted
as `serve-token` in the data directory; `AGENTMUX_TOKEN` overrides it). Open
`https://host:8642` on the tablet with TLS enabled, enter the token once, and everything —
terminals, agents, the toolkit, file browsing — works. "Add to Home Screen"
(Safari on iPad, Chrome on Android) installs it as a standalone app. Android
goes one step further: the `agentmux-android.apk` attached to each release
embeds the full core, so SSH runs from the device itself and no always-on
machine is needed (see `mobile/`). Both the Android app and the desktop app
can switch between their own core and a remote serve under Settings →
Connections → Connection, and the choice is remembered.

**Continuity and recovery.** A standalone server continues accepted group jobs
after all clients disconnect. Use the same server and token to access the
history on another device. Local coordination and scheduled backups need the
local core to stay running. Under Settings → Data & backups, save the recovery
key separately and enable scheduled encrypted snapshots. Set `AGENTMUX_BACKUP_DIR`
to an existing mounted directory before enrollment to keep copies off the
core disk. Use `agentmux --backup --help` for verification, restore to a new
profile, or unattended bootstrap. See the [migration and recovery guide (Chinese)](docs/central-backup.zh-CN.md).

Put an HTTPS reverse proxy in front for use over the public internet — for example Caddy,
which provisions its own certificate:

```bash
caddy reverse-proxy --from mux.example.com --to 127.0.0.1:8642
```

Behind a proxy, serve only needs loopback: `--addr 127.0.0.1:8642`.

## Architecture

One SSH connection per remote host, multiplexed: terminals, commands and file
transfers are channels on the same connection, so ten terminals against one host
is one authentication. A local host skips all of it and starts processes directly,
which is why it needs no sshd and no credentials. Idle connections close after ten minutes unless something holds
them.

Agents run in a login shell inside `tmux` rather than as the session's own
process, so an agent that exits leaves a usable shell in the correct directory
instead of destroying the session.

## Documentation

- [Building, testing and releasing](docs/development.md)
- [Orchestrator design](docs/orchestrator-blueprint.md) — the tool gate, trust
  levels, memory and skill layers, and the reasoning behind each (Chinese)

## License

MIT. See [LICENSE](LICENSE).
