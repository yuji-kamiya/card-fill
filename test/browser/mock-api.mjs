// A local stand-in for the Anthropic Messages API and the OpenAI Responses API, used by
// the test build of the extension (see test/test-config.mjs). Tests decide each reply.
import { createServer } from "node:http";
import { MOCK_API_PORT } from "../test-config.mjs";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

/** Claude's answer as a Messages API response body. */
export const messageWith = (assignments) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
  stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  content: [{ type: "text", text: JSON.stringify({ assignments }) }],
});

/** OpenAI's answer as a Responses API response body. */
export const responseWith = (assignments) => {
  const text = JSON.stringify({ assignments });
  return {
    id: "resp_test", object: "response", model: "gpt-6.2-astra", status: "completed",
    output: [{ type: "message", id: "msg_test", role: "assistant", status: "completed",
      content: [{ type: "output_text", text, annotations: [] }] }],
    output_text: text,
  };
};

/** Which API a request went to, from its body. */
export const apiOf = (request) => ("input" in request ? "openai" : "anthropic");

/** What the extension sent about the page ({ page_host, fields }), from either API's request. */
export const sentPage = (request) =>
  JSON.parse(apiOf(request) === "openai" ? request.input : request.messages[0].content);

export const INVALID_KEY = {
  status: 401,
  body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
};

/** As a reply: leaves the request open, like a stalled network. */
export const NO_ANSWER = Symbol("no answer");

/** Each API's model list, as GET /v1/models returns it. */
export const MODEL_LISTS = {
  anthropic: (models) => ({ data: models, has_more: false, first_id: models[0]?.id ?? null, last_id: models.at(-1)?.id ?? null }),
  openai: (models) => ({ object: "list", data: models.map((m) => ({ object: "model", owned_by: "openai", ...m })) }),
};

/**
 * Starts the mock on the build's port. `reply(request)` returns { status, body }, a body or NO_ANSWER.
 * Every request body is kept in `requests` for assertions.
 * Model lists (GET /v1/models) are answered by `listWith(api => body)` and counted in
 * `listings` as { api, key }.
 */
export async function startMockApi(port = MOCK_API_PORT) {
  const requests = [];
  const listings = [];
  const errors = []; // thrown by reply or list; the tests check it stays empty
  let reply = () => INVALID_KEY;
  let list = () => INVALID_KEY;
  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS).end();
      return;
    }
    if (req.method === "GET" && req.url.startsWith("/v1/models")) {
      // Both SDKs send the key as a bearer token; only Anthropic's sends anthropic-version.
      const api = req.headers["anthropic-version"] ? "anthropic" : "openai";
      const key = (req.headers.authorization ?? "").replace(/^Bearer /, "") || req.headers["x-api-key"];
      listings.push({ api, key });
      answerWith(res, errors, () => list(api));
      return;
    }
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      answerWith(res, errors, () => {
        const request = JSON.parse(raw || "{}");
        requests.push(request);
        return reply(request);
      });
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    requests,
    listings,
    errors,
    replyWith: (fn) => { reply = fn; },
    listWith: (fn) => { list = fn; },
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections(); // close() alone waits for requests still open
    }),
  };
}

/** Sends what `answer` returns. If it throws, prints the error and answers 400: the SDKs retry a 500. */
function answerWith(res, errors, answer) {
  try {
    send(res, answer());
  } catch (error) {
    console.error("Mock API:", error);
    errors.push(String(error));
    send(res, { status: 400, body: { error: { type: "mock_error", message: String(error) } } });
  }
}

function send(res, answer) {
  if (answer === NO_ANSWER) return;
  // { status, body } sets the HTTP status; anything else is the body (OpenAI bodies have a "status" of their own).
  const { status = 200, body = answer } = typeof answer.status === "number" && "body" in answer ? answer : {};
  const json = JSON.stringify(body); // before the headers go out, in case it throws
  res.writeHead(status, { ...CORS, "content-type": "application/json" }).end(json);
}
