import * as fs from 'fs';
import { WorkspaceGuard } from './workspaceGuard';
import { ToolExecutionError } from '../utils/errors';

export interface ReadFileArgs {
    path: string;
    maxBytes?: number;
    startLine?: number;
    endLine?: number;
}

export async function executeReadFile(args: ReadFileArgs): Promise<{ path: string; content: string; totalLines: number }> {
    const { absolutePath, relativePath } = WorkspaceGuard.validatePath(args.path);

    if (!fs.existsSync(absolutePath)) {
        throw new ToolExecutionError('read_file', `File does not exist: ${relativePath}`);
    }

    const stat = fs.statSync(absolutePath);
    const maxBytes = args.maxBytes || 200000;
    if (stat.size > maxBytes) {
        throw new ToolExecutionError('read_file', `File size (${stat.size} bytes) exceeds limit of ${maxBytes} bytes.`);
    }

    // Binary check
    const buffer = Buffer.alloc(Math.min(stat.size, 1000));
    const fd = fs.openSync(absolutePath, 'r');
    fs.readSync(fd, buffer, 0, buffer.length, 0);
    fs.closeSync(fd);

    let isBinary = false;
    for (let i = 0; i < buffer.length; i++) {
        if (buffer[i] === 0) {
            isBinary = true;
            break;
        }
    }

    if (isBinary) {
        throw new ToolExecutionError('read_file', `File "${relativePath}" is a binary file and cannot be read as text.`);
    }

    const fileContent = fs.readFileSync(absolutePath, 'utf8');
    const lines = fileContent.split('\n');
    const totalLines = lines.length;

    let selectedLines = lines;
    if (args.startLine !== undefined || args.endLine !== undefined) {
        const start = Math.max(1, args.startLine || 1) - 1;
        const end = Math.min(lines.length, args.endLine || lines.length);
        selectedLines = lines.slice(start, end);
    }

    // Numbered output for precise edit targeting
    const startLineNum = args.startLine || 1;
    const numberedContent = selectedLines
        .map((line, index) => `${String(startLineNum + index).padStart(4, ' ')} | ${line}`)
        .join('\n');

    return {
        path: relativePath,
        content: numberedContent,
        totalLines,
    };
}
