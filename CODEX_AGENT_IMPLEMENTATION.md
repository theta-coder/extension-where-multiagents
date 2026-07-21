# Codex-Style Gemini Coding Agent — Complete Implementation Specification

## 1. Objective

Convert the current Gemini chat sidebar into a workspace-aware coding agent that can:

- understand a coding task;
- inspect the currently opened VS Code workspace;
- show its plan and live progress;
- create and edit project files;
- review changes before or after applying them;
- run approved terminal commands and tests;
- recover from errors and continue working;
- use two independent Gemini API keys/models;
- keep all file access restricted to the active workspace.

The final experience should feel similar to a coding agent rather than a basic chatbot.

## 2. Current Limitations

The existing extension currently:

- sends text prompts to two Gemini models;
- shows only simple status messages;
- does not inspect workspace files;
- does not give Gemini callable tools;
- does not create or update files automatically;
- does not display file diffs;
- does not run builds, tests, or terminal commands;
- does not persist chat sessions;
- cannot retry a failed step intelligently.

These are missing capabilities, not API-key or Python-backend problems.

## 3. Recommended Architecture

```text
VS Code Webview
  - chat messages
  - plan/progress timeline
  - approval prompts
  - file change cards and diffs
        |
        | postMessage
        v
Extension Host
  - AgentController
  - GeminiClient
  - ToolRegistry
  - WorkspaceGuard
  - SessionStore
        |
        +--> Read/search workspace tools
        +--> Create/edit file tools
        +--> Diff/diagnostic tools
        +--> Approved terminal tool
        |
        v
Gemini API
  - Agent 1: planner/coder
  - Agent 2: reviewer/validator
```

No Python backend is required for the first production version. The VS Code extension host can call Gemini and VS Code APIs directly.

## 4. Required Source Structure

```text
src/
  extension.ts
  sidebarProvider.ts
  agent/
    agentController.ts
    agentLoop.ts
    prompts.ts
    types.ts
  gemini/
    geminiClient.ts
    modelDiscovery.ts
    responseParser.ts
  tools/
    toolRegistry.ts
    workspaceGuard.ts
    listFiles.ts
    readFile.ts
    searchText.ts
    createFile.ts
    editFile.ts
    applyPatch.ts
    deleteFile.ts
    diagnostics.ts
    terminal.ts
  sessions/
    sessionStore.ts
  utils/
    logger.ts
    errors.ts
media/
  main.js
  main.css
```

## 5. Agent Execution Flow

Every user task should follow this lifecycle:

```text
User submits task
  -> validate workspace and settings
  -> collect small workspace summary
  -> Agent 1 creates a plan
  -> show plan in sidebar
  -> Agent 1 requests tools
  -> extension executes safe tools
  -> tool results return to Agent 1
  -> repeat until changes are ready
  -> Agent 2 reviews changed files/diff
  -> Agent 2 requests corrections if required
  -> run approved validation commands
  -> show final summary, changed files, and test results
```

The agent loop must have limits:

- maximum 20 tool iterations per task;
- maximum 10 changed files by default;
- maximum file size allowed for automatic reading;
- request timeout and cancellation support;
- user-visible stop button;
- no infinite retries.

## 6. Gemini Tool Calling

Use Gemini function/tool declarations rather than asking the model to return informal file instructions in Markdown.

Required tool schema names:

```text
list_files
read_file
search_text
create_file
edit_file
apply_patch
get_diagnostics
run_terminal_command
delete_file
finish_task
```

Each model tool request must be:

1. validated against a strict schema;
2. checked by `WorkspaceGuard`;
3. logged in the progress timeline;
4. executed by the extension host;
5. returned to Gemini as a tool result.

Never parse arbitrary shell or filesystem actions from normal model prose.

## 7. Workspace Inspection Tools

### `list_files`

- Use `vscode.workspace.findFiles`.
- Ignore `.git`, `node_modules`, build outputs, virtual environments, and binary assets by default.
- Return relative paths only.
- Limit the number of results.

### `read_file`

- Accept a workspace-relative path.
- Reject paths outside the workspace.
- Detect binary files.
- Enforce a maximum file size.
- Return numbered or plain text content.

### `search_text`

- Search a text pattern across relevant workspace files.
- Prefer VS Code workspace APIs or a carefully controlled search implementation.
- Limit matches and result size.

### Workspace summary

At task start, collect only lightweight context:

- top-level files and folders;
- package/framework indicators;
- active editor path;
- currently selected code;
- relevant configuration files.

Do not send the entire workspace to Gemini.

## 8. File Creation and Editing

### `create_file`

- Only allow workspace-relative paths.
- Create missing parent directories safely.
- Refuse to overwrite an existing file unless explicitly allowed.
- Use `vscode.workspace.fs.writeFile` or `WorkspaceEdit`.

### `edit_file`

- Prefer exact-range edits or search-and-replace operations.
- Verify the expected old text before replacement.
- Fail safely if the file changed since it was read.

### `apply_patch`

- Accept a structured patch format.
- Validate every target path.
- Show a preview before applying high-impact changes.
- Apply all related edits atomically with `WorkspaceEdit` where possible.

### `delete_file`

- Treat deletion as destructive.
- Always require explicit user approval.
- Prefer VS Code trash/recoverable deletion when supported.

## 9. Approval Policy

Actions should be classified by risk.

### Automatically allowed

- list workspace files;
- read text files;
- search code;
- read diagnostics;
- create a new file inside the workspace when it does not exist;
- edit files when agent mode is enabled by the user.

### Approval required

- overwrite files with large changes;
- delete or rename files;
- run terminal commands;
- install dependencies;
- access the network outside Gemini API calls;
- modify files outside the workspace;
- change Git history or configuration;
- access secrets or environment files.

Approval UI must show the exact command or file operation before execution.

## 10. Terminal Tool

The terminal tool should:

- require approval for every command initially;
- use `vscode.window.createTerminal` or a controlled child process;
- execute from the workspace root;
- show command, output, exit code, and duration;
- support cancellation and timeout;
- never silently elevate privileges;
- reject dangerous commands and broad destructive paths;
- redact known secrets from output.

Recommended first-version allowlist:

```text
npm test
npm run build
npm run compile
npm run lint
npx tsc --noEmit
pytest
python -m pytest
dotnet test
cargo test
go test ./...
```

Arbitrary command support can be added later with stronger confirmation.

## 11. Two-Agent Responsibilities

### Agent 1 — Planner and Coder

- understands the request;
- explores relevant files;
- publishes a short plan;
- creates and edits files through tools;
- runs approved validation;
- reports implementation results.

### Agent 2 — Reviewer

- receives the original request;
- receives the plan, changed-file list, and diff;
- checks correctness, security, regressions, and missing requirements;
- requests targeted corrections through the same tool system;
- confirms whether validation is sufficient.

Agent 2 should not repeat the full task from scratch. It should review the actual workspace changes.

If only one key is configured, allow a single-agent mode. If two keys are configured, use the full coder/reviewer workflow.

## 12. Thinking and Progress UI

Do not display private chain-of-thought. Show concise operational progress instead:

```text
Planning task
Inspecting package.json
Searching for SidebarProvider
Editing src/sidebarProvider.ts
Creating src/tools/readFile.ts
Waiting for command approval
Running npm run compile
Reviewer checking 4 changed files
Task completed
```

The sidebar should contain:

- chat messages;
- collapsible plan checklist;
- live activity timeline;
- Stop button;
- pending approval card;
- changed-files list;
- per-file diff/open button;
- test/build results;
- final summary.

Progress events sent to the webview should use structured messages:

```ts
type ProgressEvent = {
  id: string;
  phase: 'planning' | 'tool' | 'review' | 'validation' | 'done' | 'error';
  label: string;
  detail?: string;
  status: 'pending' | 'running' | 'success' | 'error';
};
```

## 13. Streaming

Use Gemini streaming for assistant text where practical.

Webview message types:

```text
taskStarted
planUpdated
progressEvent
assistantChunk
toolRequested
approvalRequired
toolCompleted
fileChanged
diagnosticsUpdated
taskCompleted
taskFailed
taskCancelled
```

The UI must remain responsive while a task is running.

## 14. Diff and Change Tracking

Before the task begins:

- record original content for every file when first modified;
- maintain an in-memory change set;
- calculate a human-readable diff;
- list created, modified, renamed, and deleted files separately.

The user should be able to:

- open a changed file;
- inspect its diff;
- keep changes;
- revert an individual file;
- revert all changes made by the current task.

Do not use Git reset or checkout for reverting agent changes. Restore only the files captured in the task change set.

## 15. Diagnostics and Validation

After edits:

- save affected documents;
- read `vscode.languages.getDiagnostics` for changed files;
- report new errors and warnings;
- let the agent fix relevant diagnostics;
- request approval to run the project build/test command;
- capture the final exit status.

A task should not be marked successful when compilation or required tests fail unless the final response clearly reports the failure.

## 16. Session Persistence

Store non-secret chat/session data in `workspaceState` or a workspace-local controlled store:

- session ID;
- user and assistant messages;
- completed progress events;
- selected models;
- changed-file summaries;
- timestamps.

API keys must remain in VS Code `SecretStorage` only.

Provide:

- New chat;
- recent sessions;
- restore previous session;
- delete session;
- configurable history limit.

Do not store full API keys, environment values, or sensitive file contents in session history.

## 17. Security Requirements

- Resolve and normalize every filesystem path.
- Verify every final path is inside an active workspace root.
- Reject absolute paths, `..` traversal, and symlink escapes.
- Ignore `.env`, credentials, private keys, tokens, and secret stores by default.
- Never include API keys in logs, webview messages, prompts, or error output.
- Escape all user/model text rendered in the webview; prefer `textContent`.
- Add a strict Content Security Policy.
- Cap API response and tool-result sizes.
- Add timeouts and `AbortController` support.
- Keep audit logs free of secrets.
- Require confirmation before destructive or external actions.

## 18. Error Handling and Observability

Create a dedicated Output channel named `Gemini Coding Agent`.

Log every major boundary:

```text
[task] started <session-id>
[agent1] request started
[tool:read_file] src/example.ts
[tool:edit_file] success
[agent2] review started
[validation] npm run compile exited 0
[task] completed
```

Errors shown to users should be actionable:

- invalid or expired API key;
- unavailable model;
- quota/rate limit;
- network timeout;
- unsafe path rejected;
- approval declined;
- edit conflict;
- command timeout;
- compilation/test failure;
- Gemini returned an invalid tool request.

Add retry with exponential backoff only for temporary network errors and rate limits. Do not retry authentication or validation errors indefinitely.

## 19. Configuration

Recommended VS Code settings:

```json
{
  "geminiCodingAgent.maxToolIterations": 20,
  "geminiCodingAgent.maxFilesPerTask": 10,
  "geminiCodingAgent.maxReadFileBytes": 200000,
  "geminiCodingAgent.requireCommandApproval": true,
  "geminiCodingAgent.autoApplyEdits": true,
  "geminiCodingAgent.exclude": [
    "**/.git/**",
    "**/node_modules/**",
    "**/dist/**",
    "**/out/**",
    "**/.env*",
    "**/*.pem",
    "**/*.key"
  ]
}
```

## 20. Testing Requirements

### Unit tests

- workspace path validation;
- traversal and symlink rejection;
- Gemini tool-call parsing;
- file size and binary detection;
- exact edit conflict detection;
- patch application;
- secret redaction;
- retry and timeout behavior;
- agent iteration limit.

### Integration tests

- create a file in a temporary workspace;
- edit an existing file;
- reject an outside-workspace path;
- cancel a running task;
- decline command approval;
- run a successful compile command;
- report a failed test command;
- reviewer requests and applies a correction.

### Extension-host tests

- webview loads;
- saved keys are detected without exposing their values;
- progress messages render correctly;
- diff/open/revert actions work;
- task state survives hiding and reopening the sidebar.

## 21. Implementation Phases

### Phase 1 — Safe workspace agent

- extract Gemini client;
- implement agent controller and structured progress events;
- add list/read/search tools;
- add guarded create/edit tools;
- show plan and changed files;
- keep terminal execution disabled.

### Phase 2 — Review and validation

- make Agent 2 review actual diffs;
- add diagnostics collection;
- add approved build/test commands;
- add cancellation and timeouts;
- add task-level change tracking and revert.

### Phase 3 — Production UX

- Gemini response streaming;
- session persistence;
- richer diff viewer;
- recent-chat history;
- settings and model health indicators;
- automated extension-host tests;
- VSIX packaging and Marketplace metadata.

### Phase 4 — Optional cloud services

- user authentication;
- encrypted server-side settings;
- usage quotas and billing;
- telemetry with explicit consent;
- team/shared sessions.

Cloud services are not required for the free local/BYOK version.

## 22. Definition of Done

The extension is ready when all of the following work end-to-end:

- user saves one or two Gemini API keys once;
- chat opens automatically on later launches;
- user submits a task in an opened workspace;
- agent displays a plan and live progress;
- agent reads only relevant workspace files;
- agent safely creates and edits files;
- user sees changed files and diffs;
- risky actions request approval;
- approved build/tests run and show results;
- Agent 2 reviews the real changes;
- user can cancel or revert the task;
- secrets never enter the webview, prompts, or logs;
- compilation and automated tests pass;
- the extension can be packaged as a VSIX.

## 23. Recommended First Milestone

Implement this small but complete vertical slice first:

1. User asks: “Create a TypeScript hello-world file.”
2. Agent publishes a two-step plan.
3. Agent calls `list_files`.
4. Agent calls `create_file` for `src/hello.ts`.
5. Sidebar shows the file action in real time.
6. Agent 2 reviews the created file.
7. User sees the changed-file card and can open or revert it.
8. Extension runs `npm run compile` only after approval.
9. Final response reports the created file and compile result.

Once this flow is reliable, expand to multi-file edits, terminal tools, sessions, and streaming.
