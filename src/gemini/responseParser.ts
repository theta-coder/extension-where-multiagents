import { GeminiGenerateResponse, GeminiPart } from './geminiClient';
import { ModelError } from '../utils/errors';

export interface ParsedGeminiResponse {
    text: string;
    functionCalls: Array<{
        name: string;
        args: Record<string, any>;
    }>;
    rawParts: GeminiPart[];
}

export class ResponseParser {
    public static parse(response: GeminiGenerateResponse): ParsedGeminiResponse {
        const candidate = response.candidates?.[0];
        if (!candidate) {
            const blockReason = response.promptFeedback?.blockReason;
            if (blockReason) {
                throw new ModelError(`Gemini request was blocked: ${blockReason}`);
            }
            throw new ModelError('Gemini returned an empty response with no candidates.');
        }

        const parts = candidate.content?.parts || [];
        let textParts: string[] = [];
        const functionCalls: Array<{ name: string; args: Record<string, any> }> = [];

        for (const part of parts) {
            if (part.text) {
                textParts.push(part.text);
            }
            if (part.functionCall) {
                functionCalls.push({
                    name: part.functionCall.name,
                    args: part.functionCall.args || {},
                });
            }
        }

        return {
            text: textParts.join('\n').trim(),
            functionCalls,
            rawParts: parts,
        };
    }
}
