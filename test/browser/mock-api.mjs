// A local stand-in for the Anthropic Messages API, used by the test build of the
// extension (see test/test-config.mjs). Tests decide each reply.
import { createServer } from "node:http";
import { MOCK_API_PORT } from "../test-config.mjs";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, OPTIONS",
};

/** Claude's answer as a Messages API response body. */
export const messageWith = (assignments) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
  stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  content: [{ type: "text", text: JSON.stringify({ assignments }) }],
});

export const INVALID_KEY = {
  status: 401,
  body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
};

/**
 * Starts the mock on the build's port. `reply(request)` returns { status, body } or a body.
 * Every request body is kept in `requests` for assertions.
 */
export async function startMockApi(port = MOCK_API_PORT) {
  const requests = [];
  let reply = () => INVALID_KEY;
  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS).end();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const request = JSON.parse(raw || "{}");
      requests.push(request);
      const answer = reply(request);
      const { status = 200, body = answer } = answer.status ? answer : {};
      res.writeHead(status, { ...CORS, "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    requests,
    replyWith: (fn) => { reply = fn; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
