// Minimal MCP client for the hosted Concordium Agent Registry MCP service.
// The service holds no private keys: builder tools return sign-ready payloads
// ({hex, schema_json}) that we sign locally with the web SDK.
const MCP_URL = 'https://agent-registry-mcp.concordium.com/mcp';

let nextId = 1;
let sessionId: string | undefined;
let initialized = false;

async function rpc(method: string, params?: unknown): Promise<any> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const res = await fetch(MCP_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    const text = await res.text();
    if (!res.ok) throw new Error(`MCP ${method} HTTP ${res.status}: ${text.slice(0, 300)}`);
    // Response may be plain JSON or SSE-framed.
    const jsonText = text.startsWith('event:') || text.includes('\ndata:')
        ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
        : text;
    const parsed = JSON.parse(jsonText);
    if (parsed.error) throw new Error(`MCP ${method} error: ${JSON.stringify(parsed.error).slice(0, 500)}`);
    return parsed.result;
}

async function notify(method: string, params?: unknown): Promise<void> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    await fetch(MCP_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
    });
}

export async function mcpInit(): Promise<void> {
    if (initialized) return;
    await rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'radarpay-concordium', version: '0.1.0' },
    });
    await notify('notifications/initialized');
    initialized = true;
}

export async function mcpListTools(): Promise<any[]> {
    await mcpInit();
    const result = await rpc('tools/list');
    return result.tools ?? [];
}

export async function mcpCall(name: string, args: Record<string, unknown> = {}): Promise<any> {
    await mcpInit();
    const result = await rpc('tools/call', { name, arguments: args });
    if (result?.isError) {
        const msg = result.content?.map((c: any) => c.text ?? '').join(' ') ?? 'unknown MCP tool error';
        throw new Error(`MCP tool ${name} failed: ${msg.slice(0, 800)}`);
    }
    // Unwrap text content: tools return JSON text or structuredContent.
    if (result?.structuredContent !== undefined) return result.structuredContent;
    const text = result?.content?.find((c: any) => c.type === 'text')?.text;
    if (typeof text === 'string') {
        try {
            return JSON.parse(text);
        } catch {
            return text;
        }
    }
    return result;
}
