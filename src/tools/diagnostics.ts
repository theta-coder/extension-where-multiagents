import * as vscode from 'vscode';
import { WorkspaceGuard } from './workspaceGuard';

export interface DiagnosticsArgs {
    files?: string[];
}

export interface DiagnosticItem {
    file: string;
    line: number;
    column: number;
    severity: 'Error' | 'Warning' | 'Information' | 'Hint';
    message: string;
    code?: string | number;
}

export async function executeGetDiagnostics(args: DiagnosticsArgs): Promise<{ diagnostics: DiagnosticItem[]; totalErrors: number; totalWarnings: number }> {
    const allDiagnostics = vscode.languages.getDiagnostics();
    const results: DiagnosticItem[] = [];
    let totalErrors = 0;
    let totalWarnings = 0;

    const filterPaths = args.files
        ? new Set(args.files.map((f) => WorkspaceGuard.validatePath(f).relativePath))
        : null;

    for (const [uri, diags] of allDiagnostics) {
        if (!diags || diags.length === 0) continue;

        const relative = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/');
        if (WorkspaceGuard.isExcluded(relative)) continue;
        if (filterPaths && !filterPaths.has(relative)) continue;

        for (const diag of diags) {
            let sevStr: 'Error' | 'Warning' | 'Information' | 'Hint' = 'Information';
            if (diag.severity === vscode.DiagnosticSeverity.Error) {
                sevStr = 'Error';
                totalErrors++;
            } else if (diag.severity === vscode.DiagnosticSeverity.Warning) {
                sevStr = 'Warning';
                totalWarnings++;
            } else if (diag.severity === vscode.DiagnosticSeverity.Hint) {
                sevStr = 'Hint';
            }

            results.push({
                file: relative,
                line: diag.range.start.line + 1,
                column: diag.range.start.character + 1,
                severity: sevStr,
                message: diag.message,
                code: typeof diag.code === 'object' ? diag.code.value : diag.code,
            });
        }
    }

    return {
        diagnostics: results,
        totalErrors,
        totalWarnings,
    };
}
