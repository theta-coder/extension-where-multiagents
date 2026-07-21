import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { GeminiClient } from '../gemini/geminiClient';
import { AgentLoop } from './agentLoop';
import { AGENT_1_SYSTEM_PROMPT, AGENT_2_SYSTEM_PROMPT } from './prompts';
import { TaskConfig, TaskResult, FileChange, ProgressEvent, ApprovalRequest } from './types';
import { Logger } from '../utils/logger';
import { executeGetDiagnostics } from '../tools/diagnostics';
import { WorkspaceGuard } from '../tools/workspaceGuard';
import { ToolExecutionError } from '../utils/errors';

export class AgentController {
    private activeAbortController: AbortController | null = null;
    private changeSet: Map<string, FileChange> = new Map();
    private pendingApprovalResolver: ((approved: boolean) => void) | null = null;
    private maxFilesPerTask = 10;

    constructor(
        private readonly onProgressEvent: (event: ProgressEvent) => void,
        private readonly onTextChunk: (chunk: string) => void,
        private readonly onRequestApproval: (request: ApprovalRequest) => void,
        private readonly onFileChanged: (changes: FileChange[]) => void
    ) {}

    public cancelTask(): void {
        if (this.activeAbortController) {
            this.activeAbortController.abort();
            this.activeAbortController = null;
        }
        if (this.pendingApprovalResolver) {
            this.pendingApprovalResolver(false);
            this.pendingApprovalResolver = null;
        }
    }

    public handleApprovalResponse(approved: boolean): void {
        if (this.pendingApprovalResolver) {
            this.pendingApprovalResolver(approved);
            this.pendingApprovalResolver = null;
        }
    }

    public async runTask(config: TaskConfig): Promise<TaskResult> {
        this.cancelTask(); // Ensure clean slate
        this.activeAbortController = new AbortController();
        const signal = this.activeAbortController.signal;
        this.changeSet.clear();
        this.maxFilesPerTask = config.maxFilesPerTask || 10;

        Logger.log(`Starting task: "${config.prompt.slice(0, 80)}..."`, 'AgentController');

        try {
            // 1. Initial Workspace Summary
            const workspaceSummary = await this.collectWorkspaceSummary(config.selectedCode);

            // 2. Prepare Agent 1 (Coder)
            const client1 = new GeminiClient(config.apiKey1);
            const userPromptWithContext = `User Request: ${config.prompt}\n\nWorkspace Context:\n${workspaceSummary}`;

            this.onProgressEvent({
                id: 'phase_agent1',
                phase: 'planning',
                label: 'Agent 1 starting implementation...',
                status: 'running',
            });

            const agent1Result = await AgentLoop.run({
                client: client1,
                model: config.model1,
                systemInstruction: AGENT_1_SYSTEM_PROMPT,
                userPrompt: userPromptWithContext,
                context: {
                    changeTracker: (change) => this.trackFileChange(change),
                    assertCanChange: (paths) => this.assertCanChange(paths),
                    requestApproval: (req) => this.askUserApproval(req),
                    signal,
                    maxReadFileBytes: config.maxReadFileBytes || 200000,
                },
                maxIterations: config.maxToolIterations || 20,
                signal,
                onProgress: this.onProgressEvent,
                onTextChunk: this.onTextChunk,
            });

            let finalSummary = agent1Result.finishSummary;

            // 3. Agent 2 (Reviewer) - if key2 and model2 are provided
            if (config.apiKey2 && config.model2 && this.changeSet.size > 0 && !signal.aborted) {
                this.onProgressEvent({
                    id: 'phase_agent2',
                    phase: 'review',
                    label: 'Agent 2 reviewing implementation & diffs...',
                    status: 'running',
                });

                const changedFilesList = Array.from(this.changeSet.values());
                const diffSummary = changedFilesList
                    .map((fc) => `File: ${fc.relativePath} (${fc.type})\nDiff:\n${fc.diff || '(No text diff)'}`)
                    .join('\n\n');

                const reviewerPrompt = `Original User Task: ${config.prompt}\n\nAgent 1 Solution Summary:\n${agent1Result.finishSummary}\n\nChanged Files & Diffs:\n${diffSummary}\n\nPlease review these changes. If fixes are required, use tools to apply them. Otherwise call finish_task.`;

                const client2 = new GeminiClient(config.apiKey2);
                const agent2Result = await AgentLoop.run({
                    client: client2,
                    model: config.model2,
                    systemInstruction: AGENT_2_SYSTEM_PROMPT,
                    userPrompt: reviewerPrompt,
                    context: {
                        changeTracker: (change) => this.trackFileChange(change),
                        assertCanChange: (paths) => this.assertCanChange(paths),
                        requestApproval: (req) => this.askUserApproval(req),
                        signal,
                        maxReadFileBytes: config.maxReadFileBytes || 200000,
                    },
                    maxIterations: 10,
                    signal,
                    onProgress: this.onProgressEvent,
                    onTextChunk: this.onTextChunk,
                });

                finalSummary = agent2Result.finishSummary;
                this.onProgressEvent({
                    id: 'phase_agent2',
                    phase: 'review',
                    label: 'Agent 2 completed review.',
                    status: 'success',
                });
            }

            // 4. Collect final diagnostics
            const diagResult = await executeGetDiagnostics({ files: Array.from(this.changeSet.keys()) });

            const hasErrors = diagResult.totalErrors > 0;
            this.onProgressEvent({
                id: 'task_done',
                phase: hasErrors ? 'error' : 'done',
                label: hasErrors ? 'Task completed with diagnostic errors.' : 'Task finished successfully.',
                detail: `Modified ${this.changeSet.size} file(s). Diagnostics errors: ${diagResult.totalErrors}`,
                status: hasErrors ? 'error' : 'success',
            });

            return {
                success: !hasErrors,
                summary: finalSummary,
                changedFiles: Array.from(this.changeSet.values()),
                diagnosticsCount: diagResult.totalErrors,
                error: hasErrors ? `Changes were applied, but ${diagResult.totalErrors} diagnostic error(s) remain.` : undefined,
            };
        } catch (err: any) {
            const isCancel = err.name === 'CancellationError' || signal.aborted;
            const errMsg = isCancel ? 'Task was cancelled by the user.' : err?.message || 'Task failed.';

            this.onProgressEvent({
                id: 'task_error',
                phase: isCancel ? 'done' : 'error',
                label: isCancel ? 'Task cancelled.' : 'Task failed with error.',
                detail: errMsg,
                status: isCancel ? 'pending' : 'error',
            });

            return {
                success: false,
                summary: errMsg,
                changedFiles: Array.from(this.changeSet.values()),
                diagnosticsCount: 0,
                error: errMsg,
            };
        } finally {
            this.activeAbortController = null;
        }
    }

    public async revertFile(relativePath: string): Promise<boolean> {
        const change = this.changeSet.get(relativePath);
        if (!change) return false;
        const guarded = WorkspaceGuard.validatePath(change.absolutePath, change.type === 'create');
        const uri = vscode.Uri.file(guarded.absolutePath);
        if (change.type === 'create') {
            if (fs.existsSync(guarded.absolutePath)) {
                await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true });
            }
        } else if (change.originalContent !== null) {
            await vscode.workspace.fs.writeFile(uri, Buffer.from(change.originalContent, 'utf8'));
        }

        this.changeSet.delete(relativePath);
        this.onFileChanged(Array.from(this.changeSet.values()));
        return true;
    }

    public async revertAll(): Promise<void> {
        const paths = Array.from(this.changeSet.keys());
        for (const p of paths) {
            await this.revertFile(p);
        }
    }

    public getFileChange(relativePath: string): FileChange | undefined {
        return this.changeSet.get(relativePath);
    }

    private trackFileChange(change: FileChange): void {
        const existing = this.changeSet.get(change.relativePath);
        if (!existing && this.changeSet.size >= this.maxFilesPerTask) {
            // The tool has already applied its edit; restore it before rejecting the extra file.
            if (change.originalContent === null) {
                if (fs.existsSync(change.absolutePath)) fs.unlinkSync(change.absolutePath);
            } else {
                fs.mkdirSync(path.dirname(change.absolutePath), { recursive: true });
                fs.writeFileSync(change.absolutePath, change.originalContent, 'utf8');
            }
            throw new ToolExecutionError('change_tracker', `Task file limit (${this.maxFilesPerTask}) reached.`);
        }
        const originalContent = existing ? existing.originalContent : change.originalContent;
        const diff = calculateSimpleDiff(originalContent, change.currentContent);

        const updated: FileChange = {
            ...change,
            originalContent,
            diff,
        };

        this.changeSet.set(change.relativePath, updated);
        this.onFileChanged(Array.from(this.changeSet.values()));
    }

    private assertCanChange(pathsToChange: string[]): void {
        const incoming = new Set(pathsToChange.map((item) => WorkspaceGuard.validatePath(item, true).relativePath));
        let newCount = 0;
        for (const item of incoming) if (!this.changeSet.has(item)) newCount++;
        if (this.changeSet.size + newCount > this.maxFilesPerTask) {
            throw new ToolExecutionError('change_tracker', `Task file limit (${this.maxFilesPerTask}) would be exceeded.`);
        }
    }

    private askUserApproval(req: Omit<ApprovalRequest, 'id'>): Promise<boolean> {
        return new Promise((resolve) => {
            const approvalId = `approval_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
            this.pendingApprovalResolver = resolve;
            this.onRequestApproval({
                ...req,
                id: approvalId,
            });
        });
    }

    private async collectWorkspaceSummary(selectedCode?: string): Promise<string> {
        const parts: string[] = [];

        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (workspaceFolders && workspaceFolders.length > 0) {
            parts.push(`Workspace Root: ${workspaceFolders[0].uri.fsPath}`);
            const topFiles = await vscode.workspace.findFiles('*', '{**/.git/**,**/node_modules/**}', 30);
            const relNames = topFiles.map((f) => vscode.workspace.asRelativePath(f, false));
            parts.push(`Top-level items: ${relNames.join(', ')}`);
        } else {
            parts.push('No open workspace folder.');
        }

        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor) {
            const activeRel = vscode.workspace.asRelativePath(activeEditor.document.uri, false);
            parts.push(`Active file in editor: ${activeRel}`);
        }

        if (selectedCode) {
            parts.push(`User Selected Code Snippet:\n\`\`\`\n${selectedCode}\n\`\`\``);
        }

        return parts.join('\n');
    }
}

function calculateSimpleDiff(original: string | null, current: string | null): string {
    if (original === null) {
        return (current || '').split('\n').map((l) => `+ ${l}`).slice(0, 50).join('\n');
    }
    if (current === null) {
        return (original || '').split('\n').map((l) => `- ${l}`).slice(0, 50).join('\n');
    }

    const origLines = original.split('\n');
    const currLines = current.split('\n');
    const diffLines: string[] = [];

    let i = 0, j = 0;
    while (i < origLines.length || j < currLines.length) {
        if (i < origLines.length && j < currLines.length && origLines[i] === currLines[j]) {
            i++;
            j++;
        } else {
            if (i < origLines.length) {
                diffLines.push(`- ${origLines[i]}`);
                i++;
            }
            if (j < currLines.length) {
                diffLines.push(`+ ${currLines[j]}`);
                j++;
            }
        }
        if (diffLines.length > 100) {
            diffLines.push('... (diff truncated)');
            break;
        }
    }

    return diffLines.join('\n') || '(No content changes)';
}
