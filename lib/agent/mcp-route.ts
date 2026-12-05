import { createMcpHandler, McpServer, type AuthInfo } from "@modelcontextprotocol/server";
import { findMcpKey, touchMcpKey } from "@/lib/agent/mcp";
import { registerStudioEditorTools } from "@/lib/agent/mcp-tools";

export const studioMcpHandler = createMcpHandler(() => {
  const server = new McpServer({ name: "studio-editor", version: "1.0.0" }, { capabilities: { tools: {} } });
  registerStudioEditorTools(server);
  return server;
}, { legacy: "stateless", responseMode: "auto" });

export async function handleStudioMcp(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!match) return Response.json({ error: "A Studio MCP bearer key is required." }, { status: 401, headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" } });
  try {
    const key = await findMcpKey(match[1]);
    if (!key) return Response.json({ error: "This Studio MCP key is invalid, expired, or revoked. Create a new key in Studio." }, { status: 401, headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" } });
    const allowed = await touchMcpKey(key.id);
    if (!allowed) return Response.json({ error: "This Studio MCP key has exceeded its request limit. Wait one minute, then retry." }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
    const authInfo = {
      token: match[1], clientId: key.id, scopes: ["editor:read", "editor:write"],
      ...(key.expires_at ? { expiresAt: Math.floor(Date.parse(key.expires_at) / 1000) } : {}),
      extra: { userId: key.user_id, keyId: key.id },
    } as AuthInfo;
    return await studioMcpHandler.fetch(request, { authInfo });
  } catch (error) {
    console.error("Studio MCP request failed", error);
    return Response.json({ error: "Studio MCP is temporarily unavailable." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
