import * as https from 'https';

const API_HOST = 'generativelanguage.googleapis.com';

export interface ModelItem {
    id: string;
    name: string;
}

export async function fetchGeminiModels(apiKey: string): Promise<ModelItem[]> {
    const allModels: any[] = [];
    let pageToken = '';

    do {
        const query = pageToken ? `?pageSize=1000&pageToken=${encodeURIComponent(pageToken)}` : '?pageSize=1000';
        const result = await new Promise<any>((resolve, reject) => {
            const req = https.request(
                {
                    hostname: API_HOST,
                    path: `/v1beta/models${query}`,
                    method: 'GET',
                    headers: {
                        'x-goog-api-key': apiKey,
                    },
                    timeout: 30000,
                },
                (res) => {
                    let raw = '';
                    res.setEncoding('utf8');
                    res.on('data', (c) => (raw += c));
                    res.on('end', () => {
                        try {
                            resolve(JSON.parse(raw));
                        } catch {
                            reject(new Error('Failed to parse Gemini model list.'));
                        }
                    });
                }
            );
            req.on('error', reject);
            req.end();
        });

        allModels.push(...(result.models || []));
        pageToken = result.nextPageToken || '';
    } while (pageToken);

    return allModels
        .filter((m) => (m.supportedGenerationMethods || m.supportedActions || []).includes('generateContent'))
        .map((m) => ({
            id: String(m.name || '').replace(/^models\//, ''),
            name: m.displayName || String(m.name || '').replace(/^models\//, ''),
        }))
        .filter((m) => m.id)
        .sort((a, b) => a.name.localeCompare(b.name));
}
