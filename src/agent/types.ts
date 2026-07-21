export type ProgressPhase = 'planning' | 'tool' | 'review' | 'validation' | 'done' | 'error';
export type ProgressStatus = 'pending' | 'running' | 'success' | 'error';

export interface ProgressEvent {
    id: string;
    phase: ProgressPhase;
    label: string;
    detail?: string;
    status: ProgressStatus;
}

export interface PlanItem {
    id: string;
    text: string;
    done: boolean;
}

export interface FileChange {
    relativePath: string;
    absolutePath: string;
    type: 'create' | 'edit' | 'delete';
    originalContent: string | null; // null if newly created
    currentContent: string | null;  // null if deleted
    diff?: string;
}

export interface ApprovalRequest {
    id: string;
    type: 'terminal' | 'overwrite' | 'delete';
    title: string;
    description: string;
    detail: string;
    toolCallName: string;
    toolCallArgs: Record<string, any>;
}

export interface TaskConfig {
    apiKey1: string;
    apiKey2?: string;
    model1: string;
    model2?: string;
    prompt: string;
    selectedCode?: string;
    maxToolIterations?: number;
    maxFilesPerTask?: number;
    maxReadFileBytes?: number;
    requireCommandApproval?: boolean;
}

export interface TaskResult {
    success: boolean;
    summary: string;
    changedFiles: FileChange[];
    diagnosticsCount: number;
    commandResult?: {
        command: string;
        exitCode: number;
        output: string;
    };
    error?: string;
}
