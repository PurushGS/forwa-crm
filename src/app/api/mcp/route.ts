import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { errorResponse } from "@/server/http/handler";
import { resolveActor } from "@/server/http/actor";
import { createMcpServer } from "@/server/mcp/server";

/** Streamable HTTP MCP endpoint. Stateless: auth (Bearer API key or session) on every request. */
async function handle(req: Request): Promise<Response> {
  try {
    const actor = await resolveActor(req);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const server = createMcpServer(actor);
    await server.connect(transport);
    return await transport.handleRequest(req);
  } catch (e) {
    return errorResponse(e);
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
