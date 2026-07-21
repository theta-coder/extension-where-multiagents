import * as vscode from 'vscode';
import { WorkspaceGuard } from './workspaceGuard';

export interface ListFilesArgs {
    directory?: string;
    maxResults?: number;
}

export async function executeListFiles(args: ListFilesArgs): Promise<{ files: string[]; total: number }> {
    const maxResults = args.maxResults || 100;
    const excludePattern = '{**/.git/**,**/node_modules/**,**/dist/**,**/out/**,**/.env*,**/*.pem,**/*.key}';
    
    let includePattern = '**/*';
    if (args.directory) {
        const { relativePath } = WorkspaceGuard.validatePath(args.directory);
        includePattern = relativePath ? `${relativePath}/**/*` : '**/*';
    }

    const uris = await vscode.workspace.findFiles(includePattern, excludePattern, maxResults);
    const files: string[] = [];

    for (const uri of uris) {
        const relative = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/');
        if (!WorkspaceGuard.isExcluded(relative)) {
            files.push(relative);
        }
    }

    return {
        files: files.sort(),
        total: files.length,
    };
}
