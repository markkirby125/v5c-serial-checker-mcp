// Minimal, dependency-free Model Context Protocol server for the Streamable HTTP transport.
// Stateless: every POST carries one JSON-RPC message and gets a JSON reply (no sessions, no SSE stream).
// Supports initialize, ping, tools/list and tools/call. Tools are read-only calculators with no network calls.

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY_BYTES = 32768;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400"
};

function baseHeaders(extra) {
  return Object.assign({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex"
  }, CORS, extra || {});
}

function json(status, body, extra) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: baseHeaders(Object.assign({ "Content-Type": "application/json; charset=utf-8" }, extra || {}))
  });
}

function rpcError(id, code, message, data) {
  const err = { code: code, message: message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: err };
}

async function readBodyCapped(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    total += r.value.byteLength;
    if (total > MAX_BODY_BYTES) {
      try { await reader.cancel(); } catch (e) {}
      return null;
    }
    chunks.push(r.value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(buf);
}

function publicTool(t) {
  const out = { name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema };
  if (t.annotations) out.annotations = t.annotations;
  return out;
}

async function handleMessage(msg, server) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return rpcError(null, -32600, "Invalid Request");
  }
  // A JSON-RPC response from the client (has result or error, no method): accept with no reply.
  if (!("method" in msg) && ("result" in msg || "error" in msg)) {
    return null;
  }
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || !msg.method) {
    const id = ("id" in msg && (typeof msg.id === "string" || typeof msg.id === "number" || msg.id === null)) ? msg.id : null;
    return rpcError(id, -32600, "Invalid Request");
  }
  const isNotification = !("id" in msg);
  // JSON-RPC 2.0: server must not reply to notifications (messages without an id).
  if (isNotification) return null;

  const id = msg.id;
  if (id !== null && typeof id !== "string" && typeof id !== "number") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? msg.params : {};

  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0", id: id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: server.info,
          instructions: server.instructions
        }
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id: id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id: id, result: { tools: server.tools.map(publicTool) } };
    case "tools/call": {
      const name = params.name;
      const tool = server.tools.find(function (t) { return t.name === name; });
      if (!tool) return rpcError(id, -32602, "Unknown tool: " + String(name).slice(0, 80));
      const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      try {
        const out = tool.run(args);
        if (out && out.error) {
          return { jsonrpc: "2.0", id: id, result: { isError: true, content: [{ type: "text", text: out.error }] } };
        }
        return {
          jsonrpc: "2.0", id: id,
          result: {
            content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
            structuredContent: out
          }
        };
      } catch (e) {
        return { jsonrpc: "2.0", id: id, result: { isError: true, content: [{ type: "text", text: "The tool could not process those arguments." }] } };
      }
    }
    default:
      if (msg.method === "resources/list") return { jsonrpc: "2.0", id: id, result: { resources: [] } };
      if (msg.method === "prompts/list") return { jsonrpc: "2.0", id: id, result: { prompts: [] } };
      return rpcError(id, -32601, "Method not found: " + msg.method.slice(0, 80));
  }
}

export async function handleMcpRequest(request, server) {
  const method = request.method;
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: baseHeaders() });
  if (method !== "POST") {
    // No server-initiated stream: GET and DELETE get 405, as the Streamable HTTP transport allows.
    return json(405, {
      error: "Method Not Allowed. This is a Model Context Protocol endpoint: connect an MCP client with the Streamable HTTP transport and send JSON-RPC over POST.",
      docs: server.docsUrl
    }, { "Allow": "POST, OPTIONS" });
  }

  const pv = request.headers.get("MCP-Protocol-Version");
  if (pv && !SUPPORTED_PROTOCOL_VERSIONS.includes(pv)) {
    return json(400, rpcError(null, -32600, "Unsupported MCP-Protocol-Version: " + pv.slice(0, 40)));
  }

  const declared = Number(request.headers.get("Content-Length"));
  if (isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json(413, rpcError(null, -32600, "Request body too large (limit " + MAX_BODY_BYTES + " bytes)"));
  }
  let raw;
  try { raw = await readBodyCapped(request); } catch (e) { raw = ""; }
  if (raw === null) return json(413, rpcError(null, -32600, "Request body too large (limit " + MAX_BODY_BYTES + " bytes)"));

  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return json(400, rpcError(null, -32700, "Parse error")); }

  // Older clients may send a batch; answer each request in it.
  if (Array.isArray(msg)) {
    if (msg.length === 0 || msg.length > 20) return json(400, rpcError(null, -32600, "Invalid Request"));
    const replies = [];
    for (const m of msg) { const r = await handleMessage(m, server); if (r) replies.push(r); }
    return replies.length ? json(200, replies) : new Response(null, { status: 202, headers: baseHeaders() });
  }
  const reply = await handleMessage(msg, server);
  if (!reply) return new Response(null, { status: 202, headers: baseHeaders() });
  return json(200, reply);
}
