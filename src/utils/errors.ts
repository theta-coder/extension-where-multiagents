export class AgentError extends Error {
    constructor(message: string, public readonly code: string = 'AGENT_ERROR') {
        super(message);
        this.name = 'AgentError';
    }
}

export class SecurityError extends AgentError {
    constructor(message: string) {
        super(message, 'SECURITY_ERROR');
        this.name = 'SecurityError';
    }
}

export class ToolExecutionError extends AgentError {
    constructor(toolName: string, message: string) {
        super(`Tool [${toolName}] failed: ${message}`, 'TOOL_EXECUTION_ERROR');
        this.name = 'ToolExecutionError';
    }
}

export class CancellationError extends AgentError {
    constructor(message: string = 'Task was cancelled by the user.') {
        super(message, 'TASK_CANCELLED');
        this.name = 'CancellationError';
    }
}

export class ModelError extends AgentError {
    constructor(message: string) {
        super(message, 'MODEL_ERROR');
        this.name = 'ModelError';
    }
}
