import * as vscode from 'vscode';
import { spawn } from 'child_process';
import { ToolExecutionError } from '../utils/errors';
import { ALLOWED_COMMANDS, resolveSafeCommand } from '../utils/commandPolicy';

export interface TerminalArgs {
    command: string;
    timeoutMs?: number;
}

export async function executeTerminalCommand(
    args: TerminalArgs,
    signal?: AbortSignal
): Promise<{ command: string; exitCode: number; output: string; durationMs: number }> {
    const safeCommand = resolveSafeCommand(args.command);
    if (!safeCommand) {
        throw new ToolExecutionError(
            'run_terminal_command',
            `Command is not an exact allowlisted command. Allowed commands: ${ALLOWED_COMMANDS.join(', ')}`
        );
    }

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
        throw new ToolExecutionError('run_terminal_command', 'No active workspace folder to execute command in.');
    }

    const cwd = workspaceFolders[0].uri.fsPath;
    const timeout = args.timeoutMs || 60000;
    const startTime = Date.now();

    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new ToolExecutionError('run_terminal_command', 'Command execution cancelled.'));
            return;
        }

        const child = spawn(safeCommand.executable, safeCommand.args, { cwd, shell: false, windowsHide: true });
        let output = '';
        let settled = false;
        const append = (chunk: Buffer) => {
            if (output.length < 10 * 1024 * 1024) output += chunk.toString('utf8');
        };
        child.stdout.on('data', append);
        child.stderr.on('data', append);
        const timer = setTimeout(() => child.kill(), timeout);
        child.on('error', (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(new ToolExecutionError('run_terminal_command', error.message));
        });
        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ command: safeCommand.display, exitCode: code ?? 1, output: redactSecrets(output.trim()), durationMs: Date.now() - startTime });
        });

        if (signal) {
            signal.addEventListener('abort', () => {
                child.kill();
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    reject(new ToolExecutionError('run_terminal_command', 'Command execution cancelled by user.'));
                }
            });
        }
    });
}

function redactSecrets(text: string): string {
    if (!text) return text;
    return text.replace(/AIzaSy[A-Za-z0-9_-]{33}/g, 'AIzaSy***REDACTED***');
}
