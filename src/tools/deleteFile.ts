import * as vscode from 'vscode';
import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';
import { ToolExecutionError } from '../utils/errors';
import { FileChange } from '../agent/types';

export interface DeleteFileArgs {
    path: string;
}

export async function executeDeleteFile(
    args: DeleteFileArgs,
    changeTracker: (change: FileChange) => void
): Promise<{ path: string; deleted: boolean }> {
    const { absolutePath, relativePath } = WorkspaceGuard.validatePath(args.path);

    if (!fs.existsSync(absolutePath)) {
        throw new ToolExecutionError('delete_file', `File does not exist: "${relativePath}"`);
    }

    const originalContent = fs.readFileSync(absolutePath, 'utf8');

    const uri = vscode.Uri.file(absolutePath);
    await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true });

    changeTracker({
        relativePath,
        absolutePath,
        type: 'delete',
        originalContent,
        currentContent: null,
    });

    return {
        path: relativePath,
        deleted: true,
    };
}
