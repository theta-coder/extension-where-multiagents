import * as vscode from 'vscode';
import { ProgressEvent, FileChange } from '../agent/types';

export interface ChatMessageSession {
    id: string;
    role: 'user' | 'assistant' | 'system' | 'progress';
    text: string;
    timestamp: number;
    progressEvent?: ProgressEvent;
}

export interface SessionData {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    model1: string;
    model2?: string;
    messages: ChatMessageSession[];
    changedFiles: Array<{ relativePath: string; type: string }>;
}

const SESSIONS_KEY = 'geminiCodingAgent.sessions';
const CURRENT_SESSION_ID_KEY = 'geminiCodingAgent.currentSessionId';

export class SessionStore {
    constructor(private readonly context: vscode.ExtensionContext) {}

    public getAllSessions(): SessionData[] {
        return this.context.workspaceState.get<SessionData[]>(SESSIONS_KEY, []);
    }

    public getSession(id: string): SessionData | undefined {
        const sessions = this.getAllSessions();
        return sessions.find((s) => s.id === id);
    }

    public getCurrentSessionId(): string | undefined {
        return this.context.workspaceState.get<string>(CURRENT_SESSION_ID_KEY);
    }

    public createSession(title: string, model1: string, model2?: string): SessionData {
        const id = `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const newSession: SessionData = {
            id,
            title: title.slice(0, 40) || 'New Agent Chat',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            model1,
            model2,
            messages: [],
            changedFiles: [],
        };

        const sessions = this.getAllSessions();
        sessions.unshift(newSession);
        // Keep max 20 sessions
        const trimmed = sessions.slice(0, 20);
        this.context.workspaceState.update(SESSIONS_KEY, trimmed);
        this.context.workspaceState.update(CURRENT_SESSION_ID_KEY, id);
        return newSession;
    }

    public updateSession(
        id: string,
        messages: ChatMessageSession[],
        changedFiles?: FileChange[]
    ): void {
        const sessions = this.getAllSessions();
        const index = sessions.findIndex((s) => s.id === id);
        if (index === -1) return;

        sessions[index].messages = messages;
        sessions[index].updatedAt = Date.now();
        if (changedFiles) {
            sessions[index].changedFiles = changedFiles.map((fc) => ({
                relativePath: fc.relativePath,
                type: fc.type,
            }));
        }

        this.context.workspaceState.update(SESSIONS_KEY, sessions);
    }

    public deleteSession(id: string): void {
        const sessions = this.getAllSessions().filter((s) => s.id !== id);
        this.context.workspaceState.update(SESSIONS_KEY, sessions);
        if (this.getCurrentSessionId() === id) {
            this.context.workspaceState.update(CURRENT_SESSION_ID_KEY, sessions[0]?.id || undefined);
        }
    }

    public clearAll(): void {
        this.context.workspaceState.update(SESSIONS_KEY, []);
        this.context.workspaceState.update(CURRENT_SESSION_ID_KEY, undefined);
    }
}
