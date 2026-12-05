# Claude Code mods

A small CLI cockpit for teams running Claude Code in the terminal (including Bedrock) who already have agents, hooks, and instruction files. These mods draw live UI and can hold a tool call — they don't replace what you already have.

1. **context-board** — compact context card above the prompt, plus a one-line kit strip of what this session actually loaded
2. **agents-side** — one line above the prompt while subagents run (`◈ agents ● 2 running │ Explore: map auth (Grep)`); `/agents-side` opens the full pane of the main loop and every subagent
3. **session-map** — files Claude read, edited, or wrote this session, grouped by monorepo app
4. **blast-radius** — holds risky Bash until you Proceed or Cancel
5. **system-one** — routes each subagent's model and the main loop's reasoning effort with Claude's own classifier. The prompt stays on the machine. It does not draw a pane
6. **witness** — after the main loop answers, checks the reply against the edits and commands that ran. A claim that tests passed, with no test command, is handed to the next turn. The turn is not blocked
7. **hub-jobs** — one line above the prompt while an [agent-hub] job runs or finished in the last 15 minutes (`⬡ hub ● 1 running ✖ 1 blocked │ grok-a: 1m15s reading the CLI`); `/hub` opens the full pane of [agent-hub](https://github.com/yogeshvar/agent-hub) worker jobs. Each row says what the job actually did, read from git and the job's log: running, blocked at a permission prompt, committed, left changes uncommitted, or exited without changing anything

Needs Claude Code **2.1.287+** (written against **2.1.290**). If mods do not load, export `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1`.

## Install

```bash
claude plugin marketplace add yogeshvar/mod-claude
claude plugin install agents-side@mod-claude
claude plugin install context-board@mod-claude
claude plugin install session-map@mod-claude
claude plugin install blast-radius@mod-claude
claude plugin install system-one@mod-claude
claude plugin install witness@mod-claude
claude plugin install hub-jobs@mod-claude
```

Or clone and load for one session:

```bash
git clone https://github.com/yogeshvar/mod-claude.git
cd mod-claude
./start-claude
```

Then:

1. Stretch the terminal to at least **110 columns** (144 if you want unasked panes to auto-dock). Run `/tui fullscreen` so panes sit beside the transcript.
2. The **context** card sits above the prompt: used vs window, compact threshold, a stacked color bar, a small legend, and a kit line (`skills 4 · agents 2 · CLAUDE.md · plugins …`).
3. Ask Claude to spawn a couple of subagents. A one-line `agents` row appears under the context card and goes away at your next prompt once they finish. Run `/agents-side` for the full pane.
4. Run `/session-map` after Claude has read files. Rows group under `apps/api`, `apps/web`, `apps/mobile`, and `root`.
5. A `pnpm migrate`, `git reset --hard`, `git push --force`, `DROP TABLE`, `rm -rf`, or `rm .env` opens **Blast Radius**. `1` proceeds, `2` cancels. This is a safety net, not a permission system — keep hard denies in managed settings.
6. **witness** is on when the plugin is loaded. After an answer, Haiku scores the reply against the edits and Bash that ran. If the reply says the tests passed and no test command ran, the next prompt gets one hidden line: `Witness: no test command ran.` `/witness` prints the last check. The turn is not blocked.
8. Start an agent-hub job (`hub run grok-a "..." --repo .`). A one-line `hub` row appears under the context card. Run `/hub` for the full pane, where each job shows its agent, repo, time and latest output line while it runs, then one of ✔ COMMITTED, ◐ UNCOMMITTED, ∅ NO CHANGES, ✖ BLOCKED (with the refused action) or ✖ FAILED. The status line reads `hub: 2 running, 1 blocked`, and a toast fires when a job finishes. Needs `python3` and `git`, and reads `~/.hub/jobs`.
7. **system-one** is on when the plugin is loaded. A hard or risky prompt raises a subagent toward Opus and the main loop's effort toward `high`. It will not lower a model or an effort until you set `allowDowngrade` (the classifier reports no confidence). It will not change the main loop's model until you set `routeMainModel` (that drops the prompt cache). `/system-one` prints the last decision. The lines also go to the session log. Nothing is sent off the machine.

### Commands

| Plugin | Command | What it does |
| --- | --- | --- |
| agents-side | `/agents-side` | Open or close the pane |
| agents-side | `/agents-side clear` | Drop finished agents |
| agents-side | `/agents-side close` | Close the pane |
| context-board | `/context-board` | Open or close the pane (the bar stays) |
| context-board | `/context-board refresh` | Recount every category with the token-count API |
| context-board | `/context-board pane` | Force-open the pane |
| context-board | `/context-board close` | Close the pane |
| session-map | `/session-map` | Open or close the file pane |
| session-map | `/session-map clear` | Drop the file list |
| session-map | `/session-map close` | Close the pane |
| blast-radius | `/blast-radius` | Re-open the hold pane if a command is waiting |
| blast-radius | `/blast-radius close` | Cancel the held command |
| system-one | `/choice` | One choice question. Returns the option, probabilities, and confidence |
| system-one | `/score` | One rubric score. Returns the score, probabilities, and confidence |
| system-one | `/noul` | Is this statement true of the state? Returns a number from 0 to 1 |
| system-one | `/system-one` | Print the last routing decision |
| witness | `/witness` | Print the last check of the reply against what ran |
| hub-jobs | `/hub` | Open the agent-hub jobs pane |

On the agents pane, keys `1`–`9` select a row (focus the pane first: click it, or `ctrl+x tab`). `c` clears finished agents, `x` closes it.

On the context pane: `r` refresh, `x` close.

On the session map: `c` clear, `x` close.

On Blast Radius: `1` Proceed, `2` Cancel.

`openOnStart` (agents pane, off by default; session-map, off by default) and `openPaneOnStart` (context pane, off by default) are plugin options under `/config`.

## Bedrock and team machines

Claude Code on Amazon Bedrock / an API key does **not** load the built-in `sec-default` guard unless you push **managed settings**. Without that, a user-installed mod can override deny rules.

For the team:

1. Allow this marketplace (and block unknown ones) in managed settings.
2. Put `sec-default` in `prependPlugins`.
3. Keep production denies in permission rules. Blast Radius only holds commands whose *text* looks risky (`$(…)` and scripts that call `rm` can still get past it).
4. On Bedrock, `$.session.usage()` may omit `cost`. The context card then shows tokens and the window only — it does not invent dollars.

## What each one shows

**context-board** calls `$.session.usage({ breakdown: "summary" })` after each main-loop turn (local estimates, no extra API). `/context-board refresh` uses `breakdown: "full"`. The kit strip reads enabled plugins from settings, `CLAUDE.md` / `AGENTS.md` from the instruction walk, skill and agent counts from usage, and the last `Skill` tool name.

**agents-side** watches `agent.spawn`, `tool.call`, `turn.start`, `turn.complete`, and `session.measure`. It never blocks those events.

**session-map** observes `Read`, `Edit`, `Write`, and `Glob` after they run. It never blocks.

**blast-radius** classifies Bash, dry-runs `git status` / `git clean -n` when it can, and holds the call until Proceed or Cancel.

**witness** records `Edit`, `Write`, `NotebookEdit`, and Bash after they run. When the main loop finishes an answer, Haiku answers three questions about that session: which description fits (`verified`, `edited-untested`, `claimed-only`), how well the reply matches the task and the trace, and whether the reply says the tests passed. The log line is that check. Only the false test claim is attached to the next prompt. A subagent turn is left alone. If the check passes 4 seconds, the reply stands with no note. Nothing leaves the machine.

**system-one**, while it is enabled, scores every prompt before the main model starts. It asks Claude three questions in parallel — what kind of work it is (`choice`), how much reasoning it needs (`score`), and whether carrying it out would change production, move money, or destroy data (`noul`) — and attaches the JSON beside the prompt. You do not see that JSON in the transcript. `/system-one` prints the last one. A slash command is left alone. If the three calls pass 4 seconds, the prompt goes on with no JSON. Nothing is sent to TypeSafe.

The same three questions are also commands:

```
/choice Which team :: billing=Payment | technical=Bugs :: the API returns 500s
/score How frustrated :: Calm | Frustrated | Angry :: the ticket text
/noul The message is urgent :: the API has been down for 20 minutes
```

`/choice` and `/score` print the pick, a probability for every option, and a confidence. `/noul` prints a number from 0 to 1. Those numbers are Claude's, from `primitiveModel` (Haiku unless you change it). They are not a calibrated TypeSafe distribution.

The same plugin still calls `$.model.classify` at `prompt.submit` (three labels: tier, effort, risk) and again at `agent.spawn`. It applies the effort on the main loop's first `turn.step`, and the model on the subagent. A fork, a resume, a bare slash command, a timeout, or a classify error leaves the request as the engine built it. Set the switches under `/config`: `allowDowngrade` and `routeMainModel` default off.

## Check the plugins

```bash
claude plugin validate .
claude plugin validate ./plugins/agents-side
claude plugin validate ./plugins/context-board
claude plugin validate ./plugins/session-map
claude plugin validate ./plugins/blast-radius
claude plugin validate ./plugins/system-one
claude plugin validate ./plugins/witness
claude plugin test ./plugins/agents-side
claude plugin test ./plugins/context-board
claude plugin test ./plugins/session-map
claude plugin test ./plugins/blast-radius
claude plugin test ./plugins/system-one
claude plugin test ./plugins/witness
```
