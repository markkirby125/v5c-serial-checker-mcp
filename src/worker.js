// Cloudflare Worker entry point: serves the MCP endpoint at /mcp.
import { handleMcpRequest } from "./mcp-server.js";
import { SERVER } from "./tools.js";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return handleMcpRequest(request, SERVER);
    if (url.pathname === "/") return Response.redirect(SERVER.docsUrl, 302);
    return new Response("Not Found", { status: 404 });
  }
};
