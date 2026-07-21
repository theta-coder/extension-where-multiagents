import * as https from 'https';

const API_HOST = 'generativelanguage.googleapis.com';

export interface ModelItem {
    id: string;
    name: string;
}

export interface ChatTurn {
    role: 'user' | 'model';
    text: string;
}

function googleRequest(path: string, apiKey: string, method: 'GET' | 'POST', body?: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? undefined : JSON.stringify(body);
        const req = https.request(
            {
                hostname: API_HOST,
                path,
                method,
                headers: {
                    'x-goog-api-key': apiKey,
                    'Content-Type': 'application/json',
                    ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
                },
                timeout: 180000,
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
                        reject(new Error(`Gemini returned an unreadable response (HTTP ${res.statusCode || 0}).`));
                        return;
                    }

                    const status = res.statusCode || 0;
                    if (status >= 200 && status < 300) {
                        resolve(parsed);
                        return;
                    }
                    const message = parsed?.error?.message || `Gemini API returned HTTP ${status}`;
                    reject(new Error(message));
                });
            }
        );

        req.on('timeout', () => req.destroy(new Error('Gemini request timed out. Please try again.')));
        req.on('error', (error) => reject(new Error(`Could not reach Gemini API: ${error.message}`)));
        if (data) {
            req.write(data);
        }
        req.end();
    });
}

export async function fetchGeminiModels(apiKey: string): Promise<ModelItem[]> {
    const allModels: any[] = [];
    let pageToken = '';
    do {
        const query = pageToken ? `?pageSize=1000&pageToken=${encodeURIComponent(pageToken)}` : '?pageSize=1000';
        const result = await googleRequest(`/v1beta/models${query}`, apiKey, 'GET');
        allModels.push(...(result.models || []));
        pageToken = result.nextPageToken || '';
    } while (pageToken);

    return allModels
        .filter((model) => (model.supportedGenerationMethods || model.supportedActions || []).includes('generateContent'))
        .map((model) => ({
            id: String(model.name || '').replace(/^models\//, ''),
            name: model.displayName || String(model.name || '').replace(/^models\//, ''),
        }))
        .filter((model) => model.id)
        .sort((a, b) => a.name.localeCompare(b.name));
}

export async function sendGeminiChat(
    apiKey: string,
    model: string,
    history: ChatTurn[],
    systemInstruction = 'You are an expert coding assistant inside VS Code. Give practical, correct answers. When asked to change code, return complete usable code in fenced code blocks and explain only what is necessary.'
): Promise<string> {
    const cleanModel = model.replace(/^models\//, '').replace(/^gemini\//, '');
    const result = await googleRequest(
        `/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
        apiKey,
        'POST',
        {
            system_instruction: {
                parts: [{
                    text: systemInstruction,
                }],
            },
            contents: history.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] })),
        }
    );

    const text = (result.candidates || [])
        .flatMap((candidate: any) => candidate?.content?.parts || [])
        .map((part: any) => part?.text || '')
        .join('')
        .trim();
    if (!text) {
        const reason = result.promptFeedback?.blockReason;
        throw new Error(reason ? `Gemini blocked this request: ${reason}` : 'Gemini returned an empty response.');
    }
    return text;
}
