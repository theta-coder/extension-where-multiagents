import { GeminiFunctionDeclaration } from '../gemini/geminiClient';
import { executeListFiles } from './listFiles';
import { executeReadFile } from './readFile';
import { executeSearchText } from './searchText';
import { executeCreateFile } from './createFile';
import { executeEditFile } from './editFile';
import { executeApplyPatch } from './applyPatch';
import { executeDeleteFile } from './deleteFile';
import { executeGetDiagnostics } from './diagnostics';
import { executeTerminalCommand } from './terminal';
import { FileChange, ApprovalRequest } from '../agent/types';
import { ToolExecutionError } from '../utils/errors';

export const GEMINI_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
    {
        name: 'list_files',
        description: 'List workspace files, ignoring node_modules and build directories by default.',
        parameters: {
            type: 'OBJECT',
            properties: {
                directory: { type: 'STRING', description: 'Optional workspace-relative directory path.' },
                maxResults: { type: 'NUMBER', description: 'Max files to return (default 100).' },
            },
        },
    },
    {
        name: 'read_file',
        description: 'Read text content of a workspace file with line numbers.',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: { type: 'STRING', description: 'Workspace-relative path to read.' },
                startLine: { type: 'NUMBER', description: 'Optional starting line (1-indexed).' },
                endLine: { type: 'NUMBER', description: 'Optional ending line (1-indexed).' },
            },
            required: ['path'],
        },
    },
    {
        name: 'search_text',
        description: 'Search for text or regex pattern across workspace files.',
        parameters: {
            type: 'OBJECT',
            properties: {
                query: { type: 'STRING', description: 'Search term or regex pattern.' },
                isRegex: { type: 'BOOLEAN', description: 'Whether query is regex.' },
            },
            required: ['query'],
        },
    },
    {
        name: 'create_file',
        description: 'Create a new file in the workspace with content.',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: { type: 'STRING', description: 'Workspace-relative file path.' },
                content: { type: 'STRING', description: 'File content.' },
                overwrite: { type: 'BOOLEAN', description: 'Set true to overwrite if exists.' },
            },
            required: ['path', 'content'],
        },
    },
    {
        name: 'edit_file',
        description: 'Modify an existing file by replacing oldText with newText.',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: { type: 'STRING', description: 'Workspace-relative file path.' },
                oldText: { type: 'STRING', description: 'Exact existing text to replace.' },
                newText: { type: 'STRING', description: 'Replacement text.' },
            },
            required: ['path', 'oldText', 'newText'],
        },
    },
    {
        name: 'apply_patch',
        description: 'Apply multi-chunk or multi-file edits atomically.',
        parameters: {
            type: 'OBJECT',
            properties: {
                edits: {
                    type: 'ARRAY',
                    description: 'List of edits containing path, oldText, and newText.',
                    items: {
                        type: 'OBJECT',
                        properties: {
                            path: { type: 'STRING' },
                            oldText: { type: 'STRING' },
                            newText: { type: 'STRING' },
                        },
                        required: ['path', 'oldText', 'newText'],
                    },
                },
            },
            required: ['edits'],
        },
    },
    {
        name: 'delete_file',
        description: 'Delete a file in the workspace (requires user approval).',
        parameters: {
            type: 'OBJECT',
            properties: {
                path: { type: 'STRING', description: 'Workspace-relative file path to delete.' },
            },
            required: ['path'],
        },
    },
    {
        name: 'get_diagnostics',
        description: 'Retrieve current compiler errors and warnings for workspace files.',
        parameters: {
            type: 'OBJECT',
            properties: {
                files: { type: 'ARRAY', description: 'Optional list of file paths to inspect.', items: { type: 'STRING' } },
            },
        },
    },
    {
        name: 'run_terminal_command',
        description: 'Execute an allowlisted build or test command (requires user approval).',
        parameters: {
            type: 'OBJECT',
            properties: {
                command: { type: 'STRING', description: 'Allowlisted command (e.g. npm run compile, npm test).' },
            },
            required: ['command'],
        },
    },
    {
        name: 'finish_task',
        description: 'Call when implementation and validation are complete to return final summary.',
        parameters: {
            type: 'OBJECT',
            properties: {
                summary: { type: 'STRING', description: 'Final summary of changes and results.' },
            },
            required: ['summary'],
        },
    },
];

export interface ToolExecutionContext {
    changeTracker: (change: FileChange) => void;
    assertCanChange: (paths: string[]) => void;
    requestApproval: (request: Omit<ApprovalRequest, 'id'>) => Promise<boolean>;
    signal?: AbortSignal;
    maxReadFileBytes: number;
}

export class ToolRegistry {
    public static async executeToolCall(
        name: string,
        args: Record<string, any>,
        ctx: ToolExecutionContext
    ): Promise<any> {
        switch (name) {
            case 'list_files':
                return await executeListFiles(args as any);

            case 'read_file':
                return await executeReadFile({ ...args, maxBytes: Math.min(Number(args.maxBytes) || ctx.maxReadFileBytes, ctx.maxReadFileBytes) } as any);

            case 'search_text':
                return await executeSearchText(args as any);

            case 'create_file':
                ctx.assertCanChange([String(args.path || '')]);
                if (args.overwrite) {
                    const approved = await ctx.requestApproval({
                        type: 'overwrite', title: 'Approve File Overwrite',
                        description: `The agent requests to overwrite: ${args.path}`,
                        detail: args.path, toolCallName: 'create_file', toolCallArgs: args,
                    });
                    if (!approved) throw new ToolExecutionError('create_file', 'User declined overwrite approval.');
                }
                return await executeCreateFile(args as any, ctx.changeTracker);

            case 'edit_file':
                ctx.assertCanChange([String(args.path || '')]);
                if (String(args.oldText || '').length + String(args.newText || '').length > 40000) {
                    const approved = await ctx.requestApproval({
                        type: 'overwrite', title: 'Approve Large File Edit',
                        description: `The agent requests a large edit to: ${args.path}`,
                        detail: `${String(args.oldText || '').length} characters replaced with ${String(args.newText || '').length} characters`,
                        toolCallName: 'edit_file', toolCallArgs: args,
                    });
                    if (!approved) throw new ToolExecutionError('edit_file', 'User declined large edit approval.');
                }
                return await executeEditFile(args as any, ctx.changeTracker);

            case 'apply_patch':
                ctx.assertCanChange(Array.isArray(args.edits) ? args.edits.map((edit: any) => String(edit.path || '')) : []);
                if (JSON.stringify(args.edits || []).length > 50000) {
                    const approved = await ctx.requestApproval({
                        type: 'overwrite', title: 'Approve Large Multi-file Patch',
                        description: 'The agent requests a large patch across workspace files.',
                        detail: `${Array.isArray(args.edits) ? args.edits.length : 0} edit operation(s)`,
                        toolCallName: 'apply_patch', toolCallArgs: args,
                    });
                    if (!approved) throw new ToolExecutionError('apply_patch', 'User declined large patch approval.');
                }
                return await executeApplyPatch(args as any, ctx.changeTracker);

            case 'delete_file': {
                ctx.assertCanChange([String(args.path || '')]);
                const approved = await ctx.requestApproval({
                    type: 'delete',
                    title: 'Approve File Deletion',
                    description: `The agent requests to delete file: ${args.path}`,
                    detail: args.path,
                    toolCallName: 'delete_file',
                    toolCallArgs: args,
                });
                if (!approved) {
                    throw new ToolExecutionError('delete_file', 'User declined deletion approval.');
                }
                return await executeDeleteFile(args as any, ctx.changeTracker);
            }

            case 'get_diagnostics':
                return await executeGetDiagnostics(args as any);

            case 'run_terminal_command': {
                const approved = await ctx.requestApproval({
                    type: 'terminal',
                    title: 'Approve Terminal Command',
                    description: `The agent requests to execute: "${args.command}"`,
                    detail: args.command,
                    toolCallName: 'run_terminal_command',
                    toolCallArgs: args,
                });
                if (!approved) {
                    throw new ToolExecutionError('run_terminal_command', 'User declined command approval.');
                }
                return await executeTerminalCommand(args as any, ctx.signal);
            }

            case 'finish_task':
                return { finished: true, summary: args.summary };

            default:
                throw new ToolExecutionError(name, `Unknown function tool name "${name}".`);
        }
    }
}
