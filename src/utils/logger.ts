import * as vscode from 'vscode';

export class Logger {
    private static channel: vscode.OutputChannel | undefined;

    public static initialize(channel: vscode.OutputChannel): void {
        Logger.channel = channel;
    }

    public static log(message: string, context?: string): void {
        const timestamp = new Date().toISOString().split('T')[1].slice(0, 8);
        const prefix = context ? `[${context}]` : '[Agent]';
        const formatted = `[${timestamp}] ${prefix} ${Logger.redact(message)}`;
        if (Logger.channel) {
            Logger.channel.appendLine(formatted);
        } else {
            console.log(formatted);
        }
    }

    public static error(message: string, error?: any, context?: string): void {
        const errDetail = error ? ` - ${error.stack || error.message || String(error)}` : '';
        Logger.log(`ERROR: ${message}${errDetail}`, context || 'Error');
    }

    private static redact(text: string): string {
        if (!text) return text;
        // Redact Gemini API keys (AIzaSy...)
        return text.replace(/AIzaSy[A-Za-z0-9_-]{33}/g, 'AIzaSy***REDACTED***');
    }
}
