# Gemini Coder Chat

A lightweight, Codex-style coding chat in the VS Code sidebar. It connects directly from the extension host to Google Gemini, so no Python backend or CrewAI installation is required.

## Setup

1. Run `npm install` and `npm run compile`.
2. Open this extension folder in VS Code and press **F5**.
3. Open **Multi-Agent Coder** in the Extension Development Host.
4. Paste Google AI Studio API keys for the Coder and Reviewer agents, then click **Connect & open chat**.

Both keys are stored in VS Code SecretStorage. On later launches the extension opens the chat directly and automatically refreshes the models available to each key. Agent 1 creates a draft and Agent 2 reviews it to produce the final chat response.

## Features

- Dynamic Gemini model discovery for the saved API key
- Recent task-session history stored per workspace
- Workspace-aware Gemini tool loop with visible progress
- Guarded file creation, editing, patches, deletion, diagnostics, and revert
- Exact allowlisted build/test commands with explicit approval
- Two-agent coder/reviewer flow over the actual file changes
- Streaming Gemini responses, recent sessions, and real before/after diffs
- Attach selected editor code to a prompt
- Copy, insert, or replace selected code from generated fenced code blocks
- Change the model, refresh models, change the API key, or start a new chat from Settings

## Troubleshooting

- **Invalid API key / permission denied:** create or check the key in Google AI Studio, then use **Settings → Change API key**.
- **No models found:** ensure the Generative Language API is enabled for the Google project associated with the key.
- **Network error:** confirm VS Code can access `generativelanguage.googleapis.com` through your firewall or proxy.

The old `backend/` folder is retained only as legacy source and is no longer started or used by the extension.
