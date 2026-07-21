import * as vscode from 'vscode';
import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';
import { ToolExecutionError } from '../utils/errors';
import { FileChange } from '../agent/types';

export interface PatchEdit {
    path: string;
    oldText: string;
    newText: string;
}

export interface ApplyPatchArgs {
    edits: PatchEdit[];
}

export async function executeApplyPatch(
    args: ApplyPatchArgs,
    changeTracker: (change: FileChange) => void
): Promise<{ modifiedFiles: string[] }> {
    if (!args.edits || !Array.isArray(args.edits) || args.edits.length === 0) {
        throw new ToolExecutionError('apply_patch', 'No edits provided in patch payload.');
    }

    const modifiedFiles: string[] = [];
    const workspaceEdit = new vscode.WorkspaceEdit();
    const pending = new Map<string, { absolutePath: string; relativePath: string; originalContent: string; currentContent: string }>();

    for (const editItem of args.edits) {
        const { absolutePath, relativePath } = WorkspaceGuard.validatePath(editItem.path);

        if (!fs.existsSync(absolutePath)) {
            throw new ToolExecutionError('apply_patch', `File does not exist: "${relativePath}"`);
        }

        const existing = pending.get(absolutePath);
        const originalContent = existing?.originalContent ?? fs.readFileSync(absolutePath, 'utf8');
        const currentContent = existing?.currentContent ?? originalContent;
        if (!currentContent.includes(editItem.oldText)) {
            throw new ToolExecutionError('apply_patch', `Target text mismatch in file "${relativePath}"`);
        }

        const newContent = currentContent.replace(editItem.oldText, editItem.newText);
        pending.set(absolutePath, { absolutePath, relativePath, originalContent, currentContent: newContent });
    }

    for (const item of pending.values()) {
        const uri = vscode.Uri.file(item.absolutePath);
        const doc = await vscode.workspace.openTextDocument(uri);
        workspaceEdit.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), item.currentContent);
        modifiedFiles.push(item.relativePath);
    }

    const applied = await vscode.workspace.applyEdit(workspaceEdit);
    if (!applied) {
        throw new ToolExecutionError('apply_patch', 'Failed to apply atomic WorkspaceEdit.');
    }

    // Track only after the atomic edit succeeds, then save modified files.
    for (const item of pending.values()) {
        changeTracker({
            relativePath: item.relativePath,
            absolutePath: item.absolutePath,
            type: 'edit',
            originalContent: item.originalContent,
            currentContent: item.currentContent,
        });
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(item.absolutePath));
        await doc.save();
    }

    return { modifiedFiles };
}
