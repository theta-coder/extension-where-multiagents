import * as vscode from 'vscode';
import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';
import { ToolExecutionError } from '../utils/errors';
import { FileChange } from '../agent/types';

export interface EditFileArgs {
    path: string;
    oldText: string;
    newText: string;
}

export async function executeEditFile(
    args: EditFileArgs,
    changeTracker: (change: FileChange) => void
): Promise<{ path: string; modified: boolean }> {
    const { absolutePath, relativePath } = WorkspaceGuard.validatePath(args.path);

    if (!fs.existsSync(absolutePath)) {
        throw new ToolExecutionError('edit_file', `File does not exist: "${relativePath}". Use create_file to create new files.`);
    }

    const currentContent = fs.readFileSync(absolutePath, 'utf8');

    if (!currentContent.includes(args.oldText)) {
        throw new ToolExecutionError(
            'edit_file',
            `Edit failed: Could not find exact match for target text in "${relativePath}". Re-read the file to ensure oldText matches exactly.`
        );
    }

    const updatedContent = currentContent.replace(args.oldText, args.newText);

    const uri = vscode.Uri.file(absolutePath);
    const doc = await vscode.workspace.openTextDocument(uri);

    const edit = new vscode.WorkspaceEdit();
    const fullRange = new vscode.Range(0, 0, doc.lineCount, 0);
    edit.replace(uri, fullRange, updatedContent);

    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
        fs.writeFileSync(absolutePath, updatedContent, 'utf8');
    }

    const reloaded = await vscode.workspace.openTextDocument(uri);
    await reloaded.save();

    changeTracker({
        relativePath,
        absolutePath,
        type: 'edit',
        originalContent: currentContent,
        currentContent: updatedContent,
    });

    return {
        path: relativePath,
        modified: true,
    };
}
