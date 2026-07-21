import * as vscode from 'vscode';
import { SidebarProvider } from './sidebarProvider';
import { Logger } from './utils/logger';

export function activate(context: vscode.ExtensionContext): void {
    const outputChannel = vscode.window.createOutputChannel('Gemini Coding Agent');
    context.subscriptions.push(outputChannel);
    Logger.initialize(outputChannel);
    Logger.log('Gemini Coding Agent extension activated.');

    const sidebarProvider = new SidebarProvider(context, outputChannel);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider('multiAgentCoderView', sidebarProvider, {
            webviewOptions: { retainContextWhenHidden: true },
        }),
        vscode.commands.registerCommand('multiAgentCoder.openPanel', () =>
            vscode.commands.executeCommand('workbench.view.extension.multiAgentCoderSidebar')
        )
    );
}

export function deactivate(): void {}
