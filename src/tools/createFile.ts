import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';
import { ToolExecutionError } from '../utils/errors';
import { FileChange } from '../agent/types';

export interface CreateFileArgs {
    path: string;
    content: string;
    overwrite?: boolean;
}

export async function executeCreateFile(
    args: CreateFileArgs,
    changeTracker: (change: FileChange) => void
): Promise<{ path: string; created: boolean; bytes: number }> {
    const { absolutePath, relativePath } = WorkspaceGuard.validatePath(args.path, true);

    const exists = fs.existsSync(absolutePath);
    let originalContent: string | null = null;

    if (exists) {
        if (!args.overwrite) {
            throw new ToolExecutionError('create_file', `File already exists at "${relativePath}". Set overwrite=true if you intended to replace it.`);
        }
        originalContent = fs.readFileSync(absolutePath, 'utf8');
    }

    // Ensure parent directory exists
    const dir = path.dirname(absolutePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }

    const edit = new vscode.WorkspaceEdit();
    const uri = vscode.Uri.file(absolutePath);

    if (exists) {
        const doc = await vscode.workspace.openTextDocument(uri);
        const fullRange = new vscode.Range(0, 0, doc.lineCount, 0);
        edit.replace(uri, fullRange, args.content);
    } else {
        edit.createFile(uri, { ignoreIfExists: true });
        edit.insert(uri, new vscode.Position(0, 0), args.content);
    }

    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
        // Fallback to direct fs write if workspace edit fails
        fs.writeFileSync(absolutePath, args.content, 'utf8');
    }

    // Save document
    try {
        const doc = await vscode.workspace.openTextDocument(uri);
        await doc.save();
    } catch {
        // Ignored
    }

    // Track file change
    changeTracker({
        relativePath,
        absolutePath,
        type: exists ? 'edit' : 'create',
        originalContent,
        currentContent: args.content,
    });

    return {
        path: relativePath,
        created: !exists,
        bytes: Buffer.byteLength(args.content, 'utf8'),
    };
}
