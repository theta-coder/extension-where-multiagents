import * as vscode from 'vscode';
import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';

export interface SearchTextArgs {
    query: string;
    isRegex?: boolean;
    maxResults?: number;
}

export interface MatchResult {
    file: string;
    line: number;
    text: string;
}

export async function executeSearchText(args: SearchTextArgs): Promise<{ query: string; matches: MatchResult[]; total: number }> {
    const maxResults = args.maxResults || 50;
    const excludePattern = '{**/.git/**,**/node_modules/**,**/dist/**,**/out/**,**/.env*,**/*.pem,**/*.key}';
    const uris = await vscode.workspace.findFiles('**/*', excludePattern, 200);

    const matches: MatchResult[] = [];
    let regex: RegExp;

    try {
        regex = args.isRegex ? new RegExp(args.query, 'i') : new RegExp(args.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    } catch {
        regex = new RegExp(args.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }

    for (const uri of uris) {
        if (matches.length >= maxResults) break;

        const relative = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/');
        if (WorkspaceGuard.isExcluded(relative)) continue;

        try {
            const stat = fs.statSync(uri.fsPath);
            if (stat.size > 200000) continue; // Skip large files

            const content = fs.readFileSync(uri.fsPath, 'utf8');
            const lines = content.split('\n');

            for (let i = 0; i < lines.length; i++) {
                if (regex.test(lines[i])) {
                    matches.push({
                        file: relative,
                        line: i + 1,
                        text: lines[i].trim(),
                    });
                    if (matches.length >= maxResults) break;
                }
            }
        } catch {
            // Ignore unreadable files
        }
    }

    return {
        query: args.query,
        matches,
        total: matches.length,
    };
}
