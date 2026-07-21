import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { fetchGeminiModels } from './gemini/modelDiscovery';
import { AgentController } from './agent/agentController';
import { SessionStore, ChatMessageSession } from './sessions/sessionStore';
import { Logger } from './utils/logger';
import { FileChange, ProgressEvent, ApprovalRequest, TaskConfig } from './agent/types';
import { WorkspaceGuard } from './tools/workspaceGuard';

const SECRET_KEY_1 = 'multiAgentCoder.geminiApiKey';
const SECRET_KEY_2 = 'multiAgentCoder.geminiApiKey2';
const LEGACY_SECRET_KEY_1 = 'multiAgentCoder.apiKey1';
const LEGACY_SECRET_KEY_2 = 'multiAgentCoder.apiKey2';
const MODEL_KEY_1 = 'multiAgentCoder.geminiModel';
const MODEL_KEY_2 = 'multiAgentCoder.geminiModel2';

export class SidebarProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private agentController: AgentController;
    private sessionStore: SessionStore;
    private activeSessionId?: string;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly outputChannel: vscode.OutputChannel
    ) {
        this.sessionStore = new SessionStore(context);
        this.agentController = new AgentController(
            (event: ProgressEvent) => this.post({ command: 'progressEvent', event }),
            (chunk: string) => this.post({ command: 'assistantChunk', chunk }),
            (request: ApprovalRequest) => this.post({ command: 'approvalRequired', request }),
            (changes: FileChange[]) => this.post({ command: 'fileChangesUpdated', changes })
        );
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
        };
        webviewView.webview.html = this.getHtml(webviewView.webview);

        webviewView.webview.onDidReceiveMessage(async (message) => {
            try {
                switch (message.command) {
                    case 'ready':
                        await this.sendState();
                        break;
                    case 'saveSettings':
                        await this.saveSettings(message.apiKey1, message.apiKey2, message.model1, message.model2);
                        break;
                    case 'fetchModels':
                        await this.handleFetchModels(message.agent, message.apiKey);
                        break;
                    case 'startTask':
                    case 'sendMessage':
                        await this.handleStartTask(message.prompt, message.selectedCode);
                        break;
                    case 'cancelTask':
                        this.agentController.cancelTask();
                        this.post({ command: 'taskCancelled' });
                        break;
                    case 'approvalResponse':
                        this.agentController.handleApprovalResponse(message.approved);
                        break;
                    case 'openFile':
                        await this.openFileInEditor(message.relativePath);
                        break;
                    case 'openDiff':
                        await this.showDiffInEditor(message.relativePath);
                        break;
                    case 'revertFile':
                        await this.agentController.revertFile(message.relativePath);
                        vscode.window.showInformationMessage(`Reverted changes to ${message.relativePath}`);
                        break;
                    case 'revertAll':
                        await this.agentController.revertAll();
                        vscode.window.showInformationMessage('Reverted all changes for this task.');
                        break;
                    case 'getSelectedCode':
                        this.sendSelectedCode();
                        break;
                    case 'applyCode':
                        await this.applyCodeToEditor(message.code, message.mode);
                        break;
                    case 'clearKey':
                        await this.context.secrets.delete(message.agent === 2 ? SECRET_KEY_2 : SECRET_KEY_1);
                        await this.sendState();
                        break;
                    case 'newChat':
                        this.activeSessionId = undefined;
                        this.post({ command: 'sessionCleared' });
                        break;
                    case 'restoreSession':
                        this.restoreSession(message.id);
                        break;
                    case 'deleteSession':
                        this.sessionStore.deleteSession(message.id);
                        this.postSessionList();
                        break;
                }
            } catch (error: any) {
                Logger.error('Message handler error', error, 'SidebarProvider');
                this.post({ command: 'taskFailed', error: error?.message || 'Unexpected error occurred.' });
            }
        });
    }

    private async getApiKey(agent: 1 | 2): Promise<string> {
        const secretKey = agent === 1 ? SECRET_KEY_1 : SECRET_KEY_2;
        const legacyKey = agent === 1 ? LEGACY_SECRET_KEY_1 : LEGACY_SECRET_KEY_2;
        const current = await this.context.secrets.get(secretKey);
        if (current) return current;
        const legacy = await this.context.secrets.get(legacyKey);
        if (legacy) {
            await this.context.secrets.store(secretKey, legacy);
            return legacy;
        }
        return '';
    }

    private async sendState(): Promise<void> {
        const key1 = await this.getApiKey(1);
        const key2 = await this.getApiKey(2);
        this.post({ command: 'state', configured: !!key1 });
        this.postSessionList();
        if (key1) await this.handleFetchModels(1);
        if (key2) await this.handleFetchModels(2);
    }

    private async saveSettings(apiKey1: string, apiKey2: string, model1: string, model2: string): Promise<void> {
        const cleanKey1 = String(apiKey1 || '').trim();
        const cleanKey2 = String(apiKey2 || '').trim();
        if (cleanKey1) await this.context.secrets.store(SECRET_KEY_1, cleanKey1);
        if (cleanKey2) await this.context.secrets.store(SECRET_KEY_2, cleanKey2);

        const existingKey1 = await this.getApiKey(1);
        if (!existingKey1) {
            this.post({ command: 'settingsError', error: 'Please enter an API key for Agent 1.' });
            return;
        }
        if (model1) await this.context.globalState.update(MODEL_KEY_1, model1);
        if (model2) await this.context.globalState.update(MODEL_KEY_2, model2);

        this.post({ command: 'settingsSaved', configured: true });
        await this.handleFetchModels(1);
        if (await this.getApiKey(2)) await this.handleFetchModels(2);
    }

    private async handleFetchModels(agent: 1 | 2 = 1, apiKey?: string): Promise<void> {
        const suppliedKey = String(apiKey || '').trim();
        const key = suppliedKey || (await this.getApiKey(agent));
        if (!key) {
            this.post({ command: 'modelsError', error: 'Enter your Gemini API key first.' });
            return;
        }
        this.post({ command: 'modelsLoading', agent });
        try {
            const models = await fetchGeminiModels(key);
            if (!models.length) {
                throw new Error('No text-generation models are available for this API key.');
            }
            if (suppliedKey) {
                await this.context.secrets.store(agent === 1 ? SECRET_KEY_1 : SECRET_KEY_2, suppliedKey);
            }
            const modelKey = agent === 1 ? MODEL_KEY_1 : MODEL_KEY_2;
            let selected = this.context.globalState.get<string>(modelKey, '');
            if (!models.some((model) => model.id === selected)) {
                selected = models.find((model) => /flash/i.test(model.id))?.id || models[0].id;
                await this.context.globalState.update(modelKey, selected);
            }
            this.post({ command: 'modelsLoaded', agent, models, selected, configured: true });
        } catch (error: any) {
            this.post({ command: 'modelsError', agent, error: error?.message || 'Could not load Gemini models.' });
        }
    }

    private async handleStartTask(prompt: string, selectedCode?: string): Promise<void> {
        const key1 = await this.getApiKey(1);
        const key2 = await this.getApiKey(2);
        const model1 = this.context.globalState.get<string>(MODEL_KEY_1, '');
        const model2 = this.context.globalState.get<string>(MODEL_KEY_2, '');

        if (!key1) {
            this.post({ command: 'taskFailed', error: 'Please save Agent 1 API key in Settings first.' });
            return;
        }
        if (!model1) {
            this.post({ command: 'taskFailed', error: 'Please select a model for Agent 1 in Settings.' });
            return;
        }

        const userText = String(prompt || '').trim();
        if (!userText) {
            this.post({ command: 'taskFailed', error: 'Please enter a task description first.' });
            return;
        }

        const config: TaskConfig = {
            apiKey1: key1,
            apiKey2: key2 || undefined,
            model1,
            model2: model2 || undefined,
            prompt: userText,
            selectedCode,
            maxToolIterations: vscode.workspace.getConfiguration('geminiCodingAgent').get<number>('maxToolIterations', 20),
            maxFilesPerTask: vscode.workspace.getConfiguration('geminiCodingAgent').get<number>('maxFilesPerTask', 10),
            maxReadFileBytes: vscode.workspace.getConfiguration('geminiCodingAgent').get<number>('maxReadFileBytes', 200000),
            requireCommandApproval: true,
        };

        const session = this.sessionStore.createSession(userText, model1, model2 || undefined);
        this.activeSessionId = session.id;
        const userMessage: ChatMessageSession = {
            id: `msg_${Date.now()}_user`, role: 'user', text: userText, timestamp: Date.now(),
        };
        this.sessionStore.updateSession(session.id, [userMessage]);
        this.postSessionList();

        this.post({ command: 'taskStarted', prompt: userText });

        const result = await this.agentController.runTask(config);

        if (result.success) {
            this.finishSession(userMessage, result.summary, result.changedFiles);
            this.post({
                command: 'taskCompleted',
                summary: result.summary,
                changedFiles: result.changedFiles,
                diagnosticsCount: result.diagnosticsCount,
            });
        } else {
            this.finishSession(userMessage, result.error || result.summary, result.changedFiles);
            this.post({
                command: 'taskFailed',
                error: result.error || 'Task did not complete successfully.',
            });
        }
    }

    private async openFileInEditor(relativePath: string): Promise<void> {
        const { absolutePath: absPath } = WorkspaceGuard.validatePath(relativePath);
        if (fs.existsSync(absPath)) {
            const doc = await vscode.workspace.openTextDocument(absPath);
            await vscode.window.showTextDocument(doc);
        }
    }

    private async showDiffInEditor(relativePath: string): Promise<void> {
        const change = this.agentController.getFileChange(relativePath);
        if (!change) return;
        const currentDocument = await vscode.workspace.openTextDocument({ content: change.currentContent || '', language: languageForPath(relativePath) });
        const originalDocument = await vscode.workspace.openTextDocument({ content: change.originalContent || '', language: languageForPath(relativePath) });
        await vscode.commands.executeCommand('vscode.diff', originalDocument.uri, currentDocument.uri, `${relativePath} (Before ↔ After)`);
    }

    private finishSession(userMessage: ChatMessageSession, text: string, changedFiles: FileChange[]): void {
        if (!this.activeSessionId) return;
        const assistant: ChatMessageSession = {
            id: `msg_${Date.now()}_assistant`, role: 'assistant', text, timestamp: Date.now(),
        };
        this.sessionStore.updateSession(this.activeSessionId, [userMessage, assistant], changedFiles);
        this.postSessionList();
    }

    private restoreSession(id: string): void {
        const session = this.sessionStore.getSession(id);
        if (!session) return;
        this.activeSessionId = id;
        this.post({ command: 'sessionRestored', session });
    }

    private postSessionList(): void {
        this.post({ command: 'sessionsLoaded', sessions: this.sessionStore.getAllSessions().map((session) => ({
            id: session.id, title: session.title, updatedAt: session.updatedAt,
        })) });
    }

    private sendSelectedCode(): void {
        const editor = vscode.window.activeTextEditor;
        const code = editor && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : '';
        this.post({ command: 'selectedCode', code });
    }

    private async applyCodeToEditor(code: string, mode: 'replace' | 'insert'): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('Open a file before applying code.');
            return;
        }
        await editor.edit((builder) => {
            if (mode === 'replace' && !editor.selection.isEmpty) {
                builder.replace(editor.selection, code);
            } else {
                builder.insert(editor.selection.active, code);
            }
        });
    }

    private post(message: any): void {
        this.view?.webview.postMessage(message);
    }

    private getHtml(webview: vscode.Webview): string {
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.css'));
        const nonce = getNonce();

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} https:;">
    <link href="${styleUri}" rel="stylesheet">
    <title>Gemini Coding Agent</title>
</head>
<body>
    <main class="app">
        <section id="setup" class="setup" hidden>
            <h2>Connect Gemini Agent</h2>
            <p>Enter your Google AI Studio API key. Keys are securely saved by VS Code SecretStorage.</p>
            <label for="apiKey1">Agent 1 (Coder) API key</label>
            <input id="apiKey1" type="password" placeholder="AIzaSy..." autocomplete="off">
            <label for="apiKey2">Agent 2 (Reviewer) API key (Optional)</label>
            <input id="apiKey2" type="password" placeholder="AIzaSy..." autocomplete="off">
            <button id="connectBtn" class="primary">Connect & Open Agent</button>
            <div id="setupStatus" class="status"></div>
        </section>

        <section id="chat" class="chat" hidden>
            <header>
                <strong>Gemini Coding Agent</strong>
                <div class="header-actions">
                    <button id="stopBtn" class="stop-btn" title="Stop current task" hidden>⏹ Stop</button>
                    <button id="settingsBtn" class="icon-btn" title="Settings">⚙</button>
                </div>
            </header>

            <div id="settings" class="settings" hidden>
                <label for="model1">Agent 1 (Coder) model</label>
                <select id="model1"></select>
                <label for="model2">Agent 2 (Reviewer) model</label>
                <select id="model2"></select>
                <div class="row">
                    <button id="refreshBtn">Refresh Models</button>
                    <button id="changeKeyBtn">Change API Keys</button>
                    <button id="clearChatBtn">New Task</button>
                </div>
                <label for="sessionSelect">Recent sessions</label>
                <div class="row">
                    <select id="sessionSelect"><option value="">No saved sessions</option></select>
                    <button id="restoreSessionBtn">Restore</button>
                    <button id="deleteSessionBtn">Delete</button>
                </div>
                <div id="settingsStatus" class="status"></div>
            </div>

            <div id="messages" class="messages">
                <div id="welcome" class="welcome">What coding task would you like me to accomplish?</div>
            </div>

            <!-- Approval Card Overlay -->
            <div id="approvalCard" class="approval-card" hidden>
                <h4 id="approvalTitle">Approval Required</h4>
                <p id="approvalDesc"></p>
                <pre id="approvalDetail"></pre>
                <div class="approval-actions">
                    <button id="approveBtn" class="primary">Approve & Execute</button>
                    <button id="declineBtn" class="secondary">Decline</button>
                </div>
            </div>

            <!-- Changed Files Panel -->
            <div id="changedFilesPanel" class="changed-files-panel" hidden>
                <div class="panel-header">
                    <span>Changed Files (<span id="fileCount">0</span>)</span>
                    <button id="revertAllBtn" class="danger-sm">Revert All</button>
                </div>
                <ul id="filesList" class="files-list"></ul>
            </div>

            <div id="selectionBadge" class="selection-badge" hidden>
                Selected code attached <button id="removeSelectionBtn" title="Remove">×</button>
            </div>

            <div class="composer">
                <textarea id="prompt" rows="3" placeholder="e.g. Create a REST API endpoint in src/server.ts..."></textarea>
                <div class="composer-actions">
                    <button id="selectionBtn">＋ Attach Code</button>
                    <button id="sendBtn" class="primary send">Run Agent</button>
                </div>
            </div>
            <div id="chatStatus" class="status"></div>
        </section>
    </main>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
    }
}

function getNonce(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from({ length: 32 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
}

function languageForPath(relativePath: string): string {
    const ext = path.extname(relativePath).slice(1).toLowerCase();
    return ({ ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact', py: 'python', json: 'json', md: 'markdown', css: 'css', html: 'html' } as Record<string, string>)[ext] || 'plaintext';
}
