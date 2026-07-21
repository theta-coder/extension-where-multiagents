import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { SecurityError } from '../utils/errors';
import { globToRegExp } from '../utils/glob';

export class WorkspaceGuard {
    private static readonly EXCLUDED_PATTERNS = [
        /\.env(\..*)?$/i,
        /\.pem$/i,
        /\.key$/i,
        /id_rsa/i,
        /id_ed25519/i,
        /\.pfx$/i,
        /\.p12$/i,
        /credentials\.json$/i,
        /secret/i,
    ];

    /**
     * Resolves a workspace-relative path or absolute path, validating that it falls strictly
     * inside an active VS Code workspace folder.
     */
    public static validatePath(filePath: string, allowCreation: boolean = false): { absolutePath: string; relativePath: string } {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            throw new SecurityError('No workspace folder is currently open in VS Code.');
        }

        const trimmed = filePath.trim();
        if (!trimmed) {
            throw new SecurityError('Path cannot be empty.');
        }

        // Check for sensitive files
        const basename = path.basename(trimmed);
        for (const pattern of WorkspaceGuard.EXCLUDED_PATTERNS) {
            if (pattern.test(basename)) {
                throw new SecurityError(`Access denied to sensitive file pattern: "${basename}"`);
            }
        }

        // Find matching workspace folder
        let targetWorkspace: vscode.WorkspaceFolder | undefined;
        let resolvedAbs: string;

        if (path.isAbsolute(trimmed)) {
            resolvedAbs = path.normalize(trimmed);
            targetWorkspace = workspaceFolders.find((folder) => {
                const folderPath = path.normalize(folder.uri.fsPath);
                return resolvedAbs === folderPath || resolvedAbs.startsWith(folderPath + path.sep);
            });
        } else {
            // Relative path - resolve against first matching workspace folder
            targetWorkspace = workspaceFolders[0];
            resolvedAbs = path.normalize(path.resolve(targetWorkspace.uri.fsPath, trimmed));
        }

        if (!targetWorkspace) {
            throw new SecurityError(`Path "${filePath}" is outside the active VS Code workspace.`);
        }

        const rootPath = path.normalize(targetWorkspace.uri.fsPath);
        if (resolvedAbs !== rootPath && !resolvedAbs.startsWith(rootPath + path.sep)) {
            throw new SecurityError(`Path traversal detected: "${filePath}" escapes workspace root.`);
        }

        // Symlink escape check if file exists
        if (fs.existsSync(resolvedAbs)) {
            try {
                const real = fs.realpathSync(resolvedAbs);
                if (real !== rootPath && !real.startsWith(rootPath + path.sep)) {
                    throw new SecurityError(`Symlink target "${real}" escapes workspace root.`);
                }
            } catch (err: any) {
                if (err instanceof SecurityError) throw err;
            }
        } else {
            // New targets can still escape through an existing symlinked parent.
            let existingParent = path.dirname(resolvedAbs);
            while (!fs.existsSync(existingParent) && existingParent !== path.dirname(existingParent)) {
                existingParent = path.dirname(existingParent);
            }
            const realParent = fs.realpathSync(existingParent);
            const realRoot = fs.realpathSync(rootPath);
            if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) {
                throw new SecurityError(`Parent symlink target "${realParent}" escapes workspace root.`);
            }
            if (!allowCreation) {
                throw new SecurityError(`Path does not exist: "${filePath}"`);
            }
        }

        const relativePath = path.relative(rootPath, resolvedAbs).replace(/\\/g, '/');
        return { absolutePath: resolvedAbs, relativePath };
    }

    /**
     * Checks if a relative path matches exclude glob settings.
     */
    public static isExcluded(relativePath: string): boolean {
        const config = vscode.workspace.getConfiguration('geminiCodingAgent');
        const excludes: string[] = config.get('exclude') || [
            '**/.git/**',
            '**/node_modules/**',
            '**/dist/**',
            '**/out/**',
            '**/.env*',
            '**/*.pem',
            '**/*.key',
        ];

        const lower = relativePath.toLowerCase();
        if (lower.includes('node_modules/') || lower.includes('.git/') || lower.includes('dist/') || lower.includes('out/')) {
            return true;
        }

        const normalized = relativePath.replace(/\\/g, '/');
        if (excludes.some((glob) => globToRegExp(glob).test(normalized))) return true;

        const filename = path.basename(relativePath);
        for (const pattern of WorkspaceGuard.EXCLUDED_PATTERNS) {
            if (pattern.test(filename)) {
                return true;
            }
        }

        return false;
    }
}
