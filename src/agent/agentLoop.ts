import { GeminiClient, GeminiContent, GeminiPart } from '../gemini/geminiClient';
import { ResponseParser } from '../gemini/responseParser';
import { GEMINI_TOOL_DECLARATIONS, ToolExecutionContext, ToolRegistry } from '../tools/toolRegistry';
import { ProgressEvent } from './types';
import { Logger } from '../utils/logger';
import { CancellationError } from '../utils/errors';

export interface AgentLoopOptions {
    client: GeminiClient;
    model: string;
    systemInstruction: string;
    userPrompt: string;
    context: ToolExecutionContext;
    maxIterations?: number;
    signal?: AbortSignal;
    onProgress: (event: ProgressEvent) => void;
    onTextChunk?: (chunk: string) => void;
}

export interface AgentLoopResult {
    finishSummary: string;
    iterations: number;
    history: GeminiContent[];
}

export class AgentLoop {
    public static async run(options: AgentLoopOptions): Promise<AgentLoopResult> {
        const maxIterations = options.maxIterations || 20;
        const contents: GeminiContent[] = [
            {
                role: 'user',
                parts: [{ text: options.userPrompt }],
            },
        ];

        let iteration = 0;
        let finishSummary = '';

        options.onProgress({
            id: 'plan_task',
            phase: 'planning',
            label: 'Analyzing workspace and creating plan...',
            status: 'running',
        });

        while (iteration < maxIterations) {
            if (options.signal?.aborted) {
                throw new CancellationError('Task cancelled by user.');
            }

            iteration++;
            Logger.log(`Iteration ${iteration}/${maxIterations} starting...`, 'AgentLoop');

            const request = {
                system_instruction: {
                    parts: [{ text: options.systemInstruction }],
                },
                contents,
                tools: [
                    {
                        function_declarations: GEMINI_TOOL_DECLARATIONS,
                    },
                ],
                tool_config: {
                    function_calling_config: {
                        mode: 'AUTO' as const,
                    },
                },
            };

            const rawResponse = options.onTextChunk
                ? await options.client.streamGenerateContent(options.model, request, options.onTextChunk, options.signal)
                : await options.client.generateContent(options.model, request, options.signal);
            const parsed = ResponseParser.parse(rawResponse);

            // Append model response turn to conversation history
            const modelParts: GeminiPart[] = [...parsed.rawParts];
            contents.push({
                role: 'model',
                parts: modelParts,
            });

            // If no function calls requested, model returned normal text
            if (!parsed.functionCalls || parsed.functionCalls.length === 0) {
                finishSummary = parsed.text || 'Task completed.';
                options.onProgress({
                    id: `iter_${iteration}`,
                    phase: 'done',
                    label: 'Agent completed response.',
                    status: 'success',
                });
                break;
            }

            // Process requested function calls
            let finishedByTool = false;
            const functionResponseParts: GeminiPart[] = [];

            for (const call of parsed.functionCalls) {
                if (options.signal?.aborted) {
                    throw new CancellationError('Task cancelled by user.');
                }

                const progressId = `tool_${iteration}_${call.name}`;
                options.onProgress({
                    id: progressId,
                    phase: 'tool',
                    label: `Tool: ${call.name}`,
                    detail: formatToolDetail(call.name, call.args),
                    status: 'running',
                });

                Logger.log(`Executing tool [${call.name}] with args: ${JSON.stringify(call.args)}`, 'AgentLoop');

                try {
                    const result = await ToolRegistry.executeToolCall(call.name, call.args, options.context);

                    options.onProgress({
                        id: progressId,
                        phase: 'tool',
                        label: `Tool: ${call.name}`,
                        detail: formatToolDetail(call.name, call.args),
                        status: 'success',
                    });

                    if (call.name === 'finish_task') {
                        finishSummary = result.summary || 'Task completed successfully.';
                        finishedByTool = true;
                    }

                    functionResponseParts.push({
                        functionResponse: {
                            name: call.name,
                            response: { name: call.name, content: result },
                        },
                    });
                } catch (toolErr: any) {
                    const errMessage = toolErr?.message || 'Tool execution failed.';
                    Logger.error(`Tool [${call.name}] failed: ${errMessage}`, toolErr, 'AgentLoop');

                    options.onProgress({
                        id: progressId,
                        phase: 'tool',
                        label: `Tool: ${call.name}`,
                        detail: `Error: ${errMessage}`,
                        status: 'error',
                    });

                    functionResponseParts.push({
                        functionResponse: {
                            name: call.name,
                            response: { name: call.name, error: errMessage },
                        },
                    });
                }
            }

            // Append function results as function role turn
            contents.push({
                role: 'function',
                parts: functionResponseParts,
            });

            if (finishedByTool) {
                break;
            }
        }

        if (iteration >= maxIterations && !finishSummary) {
            finishSummary = `Reached maximum allowed tool iterations (${maxIterations}). Partial results preserved.`;
        }

        return {
            finishSummary,
            iterations: iteration,
            history: contents,
        };
    }
}

function formatToolDetail(name: string, args: Record<string, any>): string {
    switch (name) {
        case 'read_file':
        case 'create_file':
        case 'edit_file':
        case 'delete_file':
            return String(args.path || '');
        case 'search_text':
            return `Query: "${args.query}"`;
        case 'run_terminal_command':
            return String(args.command || '');
        default:
            return Object.keys(args).length ? JSON.stringify(args) : '';
    }
}
