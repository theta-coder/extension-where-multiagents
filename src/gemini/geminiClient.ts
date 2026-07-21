import * as https from 'https';
import { ModelError } from '../utils/errors';
import { Logger } from '../utils/logger';

const API_HOST = 'generativelanguage.googleapis.com';

export interface GeminiFunctionDeclaration {
    name: string;
    description: string;
    parameters?: {
        type: 'OBJECT';
        properties: Record<string, {
            type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';
            description?: string;
            enum?: string[];
            items?: any;
            properties?: any;
            required?: string[];
        }>;
        required?: string[];
    };
}

export interface GeminiPart {
    text?: string;
    functionCall?: {
        name: string;
        args: Record<string, any>;
    };
    functionResponse?: {
        name: string;
        response: Record<string, any>;
    };
}

export interface GeminiContent {
    role: 'user' | 'model' | 'function';
    parts: GeminiPart[];
}

export interface GeminiGenerateRequest {
    system_instruction?: {
        parts: Array<{ text: string }>;
    };
    contents: GeminiContent[];
    tools?: Array<{
        function_declarations: GeminiFunctionDeclaration[];
    }>;
    tool_config?: {
        function_calling_config?: {
            mode?: 'AUTO' | 'ANY' | 'NONE';
        };
    };
    generationConfig?: {
        temperature?: number;
        topP?: number;
        maxOutputTokens?: number;
    };
}

export interface GeminiCandidate {
    content?: {
        role: 'model';
        parts: GeminiPart[];
    };
    finishReason?: string;
}

export interface GeminiGenerateResponse {
    candidates?: GeminiCandidate[];
    promptFeedback?: {
        blockReason?: string;
    };
}

export class GeminiClient {
    constructor(private readonly apiKey: string) {}

    public async generateContent(
        model: string,
        request: GeminiGenerateRequest,
        signal?: AbortSignal
    ): Promise<GeminiGenerateResponse> {
        const cleanModel = model.replace(/^models\//, '').replace(/^gemini\//, '');
        const path = `/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
        return this.requestWithRetry(path, request, signal);
    }

    public async streamGenerateContent(
        model: string,
        request: GeminiGenerateRequest,
        onText: (chunk: string) => void,
        signal?: AbortSignal
    ): Promise<GeminiGenerateResponse> {
        const cleanModel = model.replace(/^models\//, '').replace(/^gemini\//, '');
        const requestPath = `/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
        let delay = 1000;
        for (let attempt = 0; ; attempt++) {
            try {
                return await this.rawStreamRequest(requestPath, request, onText, signal);
            } catch (error: any) {
                const retryable = /HTTP (429|503)|RESOURCE_EXHAUSTED/i.test(error?.message || '');
                if (!retryable || attempt >= 3 || signal?.aborted) throw error;
                await abortableDelay(delay, signal);
                delay *= 2;
            }
        }
    }

    private async requestWithRetry(
        path: string,
        body: any,
        signal?: AbortSignal,
        maxRetries: number = 3
    ): Promise<any> {
        let attempt = 0;
        let delay = 1000;

        while (true) {
            try {
                return await this.rawRequest(path, body, signal);
            } catch (err: any) {
                attempt++;
                const isRetryable = err.message && (err.message.includes('429') || err.message.includes('503') || err.message.includes('RESOURCE_EXHAUSTED'));
                if (isRetryable && attempt <= maxRetries && !signal?.aborted) {
                    Logger.log(`Gemini rate limited/busy. Retrying in ${delay}ms (Attempt ${attempt}/${maxRetries})...`, 'GeminiClient');
                    await new Promise((resolve) => setTimeout(resolve, delay));
                    delay *= 2;
                    continue;
                }
                throw err;
            }
        }
    }

    private rawRequest(path: string, body: any, signal?: AbortSignal): Promise<any> {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(new Error('Request cancelled by user.'));
                return;
            }

            const data = JSON.stringify(body);
            const req = https.request(
                {
                    hostname: API_HOST,
                    path,
                    method: 'POST',
                    headers: {
                        'x-goog-api-key': this.apiKey,
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(data),
                    },
                    timeout: 120000,
                },
                (res) => {
                    let raw = '';
                    res.setEncoding('utf8');
                    res.on('data', (chunk) => (raw += chunk));
                    res.on('end', () => {
                        let parsed: any = {};
                        try {
                            parsed = raw ? JSON.parse(raw) : {};
                        } catch {
                            reject(new ModelError(`Gemini returned invalid JSON response (HTTP ${res.statusCode || 0}).`));
                            return;
                        }

                        const status = res.statusCode || 0;
                        if (status >= 200 && status < 300) {
                            resolve(parsed);
                            return;
                        }

                        const msg = parsed?.error?.message || `HTTP ${status}`;
                        reject(new ModelError(`Gemini API Error: ${msg}`));
                    });
                }
            );

            const onAbort = () => {
                req.destroy();
                reject(new Error('Task cancelled by user.'));
            };

            if (signal) {
                signal.addEventListener('abort', onAbort, { once: true });
            }

            req.on('timeout', () => {
                req.destroy(new ModelError('Gemini API request timed out (120s).'));
            });

            req.on('error', (err) => {
                if (signal?.aborted) {
                    reject(new Error('Task cancelled by user.'));
                } else {
                    reject(new ModelError(`Network error reaching Gemini: ${err.message}`));
                }
            });

            req.write(data);
            req.end();
        });
    }

    private rawStreamRequest(
        requestPath: string,
        body: GeminiGenerateRequest,
        onText: (chunk: string) => void,
        signal?: AbortSignal
    ): Promise<GeminiGenerateResponse> {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) return reject(new Error('Request cancelled by user.'));
            const data = JSON.stringify(body);
            const collectedParts: GeminiPart[] = [];
            let buffer = '';
            const req = https.request({
                hostname: API_HOST,
                path: requestPath,
                method: 'POST',
                headers: {
                    'x-goog-api-key': this.apiKey,
                    'Content-Type': 'application/json',
                    Accept: 'text/event-stream',
                    'Content-Length': Buffer.byteLength(data),
                },
                timeout: 120000,
            }, (res) => {
                if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
                    let errorBody = '';
                    res.on('data', (chunk) => (errorBody += chunk.toString('utf8')));
                    res.on('end', () => reject(new ModelError(`Gemini streaming API error (HTTP ${res.statusCode}): ${errorBody.slice(0, 500)}`)));
                    return;
                }
                res.setEncoding('utf8');
                res.on('data', (chunk) => {
                    buffer += chunk;
                    const events = buffer.split(/\r?\n\r?\n/);
                    buffer = events.pop() || '';
                    for (const event of events) {
                        const payload = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
                        if (!payload || payload === '[DONE]') continue;
                        try {
                            const parsed = JSON.parse(payload) as GeminiGenerateResponse;
                            const parts = parsed.candidates?.[0]?.content?.parts || [];
                            for (const part of parts) {
                                collectedParts.push(part);
                                if (part.text) onText(part.text);
                            }
                        } catch (error: any) {
                            Logger.error('Could not parse Gemini SSE event', error, 'GeminiClient');
                        }
                    }
                });
                res.on('end', () => resolve({ candidates: [{ content: { role: 'model', parts: collectedParts } }] }));
            });
            const onAbort = () => req.destroy(new Error('Task cancelled by user.'));
            signal?.addEventListener('abort', onAbort, { once: true });
            req.on('timeout', () => req.destroy(new ModelError('Gemini streaming request timed out (120s).')));
            req.on('error', (error) => reject(signal?.aborted ? new Error('Task cancelled by user.') : new ModelError(`Network error reaching Gemini: ${error.message}`)));
            req.write(data);
            req.end();
        });
    }
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new Error('Task cancelled by user.'));
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Task cancelled by user.'));
        }, { once: true });
    });
}
