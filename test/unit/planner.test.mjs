import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import {
  splitNumber, buildFillItems, hideCard, parseAssignments, planAssignments, listModels, isOpenAIChatModel, FillError, ROLES,
} from "../../src/planner.js";
import { PROVIDERS, activeSettings } from "../../src/constants.js";

const VISA = "4111111111111111";
const AMEX = "378282246310005";

describe("splitNumber", () => {
  it("splits 16 digits into four boxes of four", () => {
    assert.deepEqual(splitNumber(VISA, [4, 4, 4, 4]), ["4111", "1111", "1111", "1111"]);
  });

  it("follows each box's maxLength when they add up", () => {
    assert.deepEqual(splitNumber(AMEX, [4, 6, 5]), ["3782", "822463", "10005"]);
  });

  it("uses the 4-6-5 Amex layout for 15 digits in three boxes without maxLength", () => {
    assert.deepEqual(splitNumber(AMEX, [0, 0, 0]), ["3782", "822463", "10005"]);
  });

  it("uses the 4-6-4 Diners layout for 14 digits in three boxes without maxLength", () => {
    assert.deepEqual(splitNumber("30569309025904", [0, 0, 0]), ["3056", "930902", "5904"]);
  });

  it("puts whatever is left into the last box when maxLength is unknown", () => {
    assert.deepEqual(splitNumber("4111111111111111222", [0, 0, 0, 0]), ["4111", "1111", "1111", "1111222"]);
  });

  it("ignores maxLength that can't hold the whole number", () => {
    assert.deepEqual(splitNumber(VISA, [3, 3, 3, 3]), ["4111", "1111", "1111", "1111"]);
  });

  it("ignores maxLength that would leave the last box empty", () => {
    assert.deepEqual(splitNumber(VISA, [16, 16, 16, 16]), ["4111", "1111", "1111", "1111"]);
    assert.deepEqual(splitNumber(AMEX, [15, 15, 15]), ["3782", "822463", "10005"]);
  });

  it("still follows maxLength for two boxes of eight and for Amex in four of four", () => {
    assert.deepEqual(splitNumber(VISA, [8, 8]), ["41111111", "11111111"]);
    assert.deepEqual(splitNumber(AMEX, [4, 4, 4, 4]), ["3782", "8224", "6310", "005"]);
  });

  it("returns nothing for no boxes", () => {
    assert.deepEqual(splitNumber(VISA, []), []);
  });
});

describe("buildFillItems", () => {
  const field = (id, extra = {}) => [id, { field_id: id, frameId: 0, localId: id, ...extra }];
  const card = { number: "4111 1111 1111 1111", expMonth: 3, expYear: 2028, cvc: "123", name: "Taro  Yamada Jr" };
  const valuesByRole = (assignments, fields) =>
    Object.fromEntries(buildFillItems(assignments, card, new Map(fields)).map((i) => [i.field_id ?? i.localId, i.value]));

  it("orders split number boxes by part_index, not by the order Claude listed them", () => {
    const fields = ["a", "b", "c", "d"].map((id) => field(id, { maxLength: 4 }));
    const assignments = [
      { field_id: "c", role: "cc_number_part", part_index: 3 },
      { field_id: "a", role: "cc_number_part", part_index: 1 },
      { field_id: "d", role: "cc_number_part", part_index: 4 },
      { field_id: "b", role: "cc_number_part", part_index: 2 },
    ];
    assert.deepEqual(valuesByRole(assignments, fields), { a: "4111", b: "1111", c: "1111", d: "1111" });
  });

  it("strips spaces from the number for a single number field", () => {
    assert.equal(valuesByRole([{ field_id: "n", role: "cc_number", part_index: 0 }], [field("n")]).n, VISA);
  });

  it("formats combined expiry fields as MM/YY and MM/YYYY", () => {
    const v = valuesByRole([
      { field_id: "s", role: "exp_mmyy", part_index: 0 },
      { field_id: "l", role: "exp_mmyyyy", part_index: 0 },
    ], [field("s"), field("l")]);
    assert.deepEqual(v, { s: "03/28", l: "03/2028" });
  });

  it("splits the name into first and the rest for separate name fields", () => {
    const v = valuesByRole([
      { field_id: "f", role: "cardholder_first_name", part_index: 0 },
      { field_id: "l", role: "cardholder_last_name", part_index: 0 },
    ], [field("f"), field("l")]);
    assert.deepEqual(v, { f: "Taro", l: "Yamada Jr" });
  });

  it("passes month and year through so the page can match its own select options", () => {
    const [item] = buildFillItems([{ field_id: "m", role: "exp_month", part_index: 0 }], card, new Map([field("m")]));
    assert.equal(item.month, 3);
    assert.equal(item.year, 2028);
  });

  it("passes month and year through for combined expiry fields too", () => {
    for (const role of ["exp_mmyy", "exp_mmyyyy"]) {
      const [item] = buildFillItems([{ field_id: "e", role, part_index: 0 }], card, new Map([field("e")]));
      assert.deepEqual([item.month, item.year], [3, 2028], role);
    }
  });

  it("keeps the leading zero of years like 2005 in MM/YY", () => {
    const [item] = buildFillItems([{ field_id: "e", role: "exp_mmyy", part_index: 0 }],
      { number: VISA, expMonth: 1, expYear: 2005 }, new Map([field("e")]));
    assert.equal(item.value, "01/05");
  });

  it("adds month and year only to the fields that use them", () => {
    const [item] = buildFillItems([{ field_id: "n", role: "cc_number", part_index: 0 }], card, new Map([field("n")]));
    assert.deepEqual(Object.keys(item).sort(), ["frameId", "localId", "role", "value"]);
  });
});

describe("hideCard", () => {
  const card = { number: "4242 4242 4242 4242", expMonth: 3, expYear: 2028, cvc: "987", name: "Taro (T.) Yamada" };
  const hidden = (text) => hideCard([{ field_id: "0:1", textAfter: text }], card)[0].textAfter;

  for (const [text, want] of [
    ["4242 4242 4242 4242", "•"],
    ["Card 4242-4242-42", "Card •"], // cut to length
    ["ending in 4242", "ending in •"],
    ["TARO (T.)  YAMADA", "•"],
    ["03 / 28, 3/2028", "•, •"],
    ["CVC 987", "CVC •"],
    ["•••• 4242 03/28", "•••• • •"],
    ["•••• 4242 987", "•••• • •"],
    ["Yamada, Taro", "•, •"],
    ["４２４２ ４２４２", "•"],
    ["03–28, 03.28, 03月28年", "•, •, •年"],
  ]) it(`hides "${text}"`, () => assert.equal(hidden(text), want));

  for (const text of ["1234 5678 9012 3456", "MM/YY", "/20", "090-1234-5678", "カード番号", "2026", "03/2029", "(半角数字3桁)"]) {
    it(`keeps "${text}"`, () => assert.equal(hidden(text), text));
  }

  it("leaves names, ids and options as they are, and works without a name or CVC", () => {
    const field = { field_id: "0:987", name: "f987", options: ["987|987"], labels: ["Card number"] };
    assert.deepEqual(hideCard([field], card), [field]);
    assert.deepEqual(hideCard([field], { number: card.number }), [field]);
  });
});

describe("parseAssignments", () => {
  const fields = [{ field_id: "0:1" }, { field_id: "0:2" }];
  const reply = (assignments) => JSON.stringify({ assignments });

  it("drops ids that aren't on the page and repeats of the same id", () => {
    const got = parseAssignments(reply([
      { field_id: "0:1", role: "cc_number", part_index: 0 },
      { field_id: "9:9", role: "cvc", part_index: 0 },
      { field_id: "0:1", role: "cvc", part_index: 0 },
      { field_id: "0:2", role: "cvc", part_index: 0 },
    ]), fields);
    assert.deepEqual(got.map((a) => `${a.field_id}=${a.role}`), ["0:1=cc_number", "0:2=cvc"]);
  });

  for (const [what, text] of [["unreadable", "not json"], ["missing", undefined], ["shapeless", '{"x":1}']]) {
    it(`treats a ${what} answer as a failed judgement`, () => {
      assert.throws(() => parseAssignments(text, fields), (e) => e instanceof FillError && e.key === "errJudge");
    });
  }
});

const isFillError = (key, cause) => (e) => e instanceof FillError && e.key === key && (!cause || e.cause === cause);
const FIELDS = [{ field_id: "0:1", name: "cn1" }];
const ANSWER = '{"assignments":[{"field_id":"0:1","role":"cc_number","part_index":0}]}';

describe("planAssignments with Claude", () => {
  const fakeClient = (create) => ({ beta: { messages: { create } } });
  const answer = (text, stop_reason = "end_turn") => async () => ({ stop_reason, content: [{ type: "text", text }] });

  it("sends field descriptions and the hostname, and nothing that looks like card data", async () => {
    let sent;
    const client = fakeClient(async (req) => {
      sent = req;
      return answer('{"assignments":[]}')();
    });
    await planAssignments({ client, pageHost: "shop.example.com", fields: FIELDS });
    const body = JSON.parse(sent.messages[0].content);
    assert.deepEqual(body, { page_host: "shop.example.com", fields: FIELDS });
    assert.equal(sent.model, "claude-opus-5-5");
    assert.deepEqual([sent.betas, sent.fallbacks, sent.output_config.effort], [["server-side-fallback-2026-07-01"], "default", "low"]);
    assert.deepEqual(sent.output_config.format.schema.properties.assignments.items.properties.role.enum, ROLES);
  });

  it("leaves out fallbacks and effort for a model that doesn't take them", async () => {
    let sent;
    const client = fakeClient(async (req) => { sent = req; return answer(ANSWER)(); });
    await planAssignments({ client, model: { id: "claude-haiku-4-5" }, pageHost: "x", fields: FIELDS });
    assert.equal(sent.model, "claude-haiku-4-5");
    for (const key of ["betas", "fallbacks"]) assert.ok(!(key in sent), key);
    assert.ok(!("effort" in sent.output_config));
  });

  it("reads the assignments from the answer", async () => {
    const got = await planAssignments({ client: fakeClient(answer(ANSWER)), pageHost: "x", fields: FIELDS });
    assert.deepEqual(got, [{ field_id: "0:1", role: "cc_number", part_index: 0 }]);
  });

  for (const stop of ["refusal", "max_tokens"]) {
    it(`rejects a ${stop} answer instead of filling from it`, async () => {
      await assert.rejects(planAssignments({ client: fakeClient(answer(ANSWER, stop)), pageHost: "x", fields: FIELDS }),
        isFillError("errJudge"));
    });
  }

  const cases = [
    [new Anthropic.AuthenticationError(401, {}, "bad key", new Headers()), "errKeyInvalid"],
    [new Anthropic.NotFoundError(404, {}, "no model", new Headers()), "errModel"],
    [new Anthropic.RateLimitError(429, {}, "slow down", new Headers()), "errBusy"],
    [new Anthropic.APIConnectionError({ message: "offline" }), "errOffline"],
    [new Error("boom"), "errGeneric"],
  ];
  for (const [err, key] of cases) {
    it(`maps ${err.constructor.name} to the "${key}" message`, async () => {
      const client = fakeClient(async () => { throw err; });
      await assert.rejects(planAssignments({ client, pageHost: "x", fields: [] }), isFillError(key, err));
    });
  }

  it("names Anthropic when it can't be reached", async () => {
    const client = fakeClient(async () => { throw new Anthropic.APIConnectionError({ message: "offline" }); });
    await assert.rejects(planAssignments({ client, pageHost: "x", fields: [] }), (e) => e.subs[0] === "Anthropic");
  });
});

describe("planAssignments with OpenAI", () => {
  const fakeClient = (create) => ({ responses: { create } });
  const output = (content, status = "completed") => async () => ({
    status, output: [{ type: "message", role: "assistant", content: [content] }],
    output_text: content.type === "output_text" ? content.text : "",
  });
  const plan = (client, more) =>
    planAssignments({ provider: "openai", model: { id: "gpt-6.2-astra" }, client, pageHost: "shop.example.com", fields: FIELDS, ...more });

  it("sends the same description with a strict schema, and asks OpenAI not to store it", async () => {
    let sent;
    await plan(fakeClient(async (req) => {
      sent = req;
      return output({ type: "output_text", text: '{"assignments":[]}' })();
    }));
    assert.deepEqual(JSON.parse(sent.input), { page_host: "shop.example.com", fields: FIELDS });
    assert.equal(sent.model, "gpt-6.2-astra");
    assert.equal(sent.store, false);
    assert.equal(sent.text.format.strict, true);
    assert.deepEqual(sent.text.format.schema.properties.assignments.items.properties.role.enum, ROLES);
  });

  it("uses the chosen model", async () => {
    let sent;
    await plan(fakeClient(async (req) => { sent = req; return output({ type: "output_text", text: ANSWER })(); }),
      { model: { id: "gpt-6-luna" } });
    assert.equal(sent.model, "gpt-6-luna");
  });

  it("reads the assignments from the answer", async () => {
    const got = await plan(fakeClient(output({ type: "output_text", text: ANSWER })));
    assert.deepEqual(got, [{ field_id: "0:1", role: "cc_number", part_index: 0 }]);
  });

  it("rejects a refusal instead of filling from it", async () => {
    await assert.rejects(plan(fakeClient(output({ type: "refusal", refusal: "no" }))), isFillError("errJudge"));
  });

  it("rejects a cut-off answer instead of filling from it", async () => {
    await assert.rejects(plan(fakeClient(output({ type: "output_text", text: ANSWER }, "incomplete"))), isFillError("errJudge"));
  });

  const cases = [
    [new OpenAI.AuthenticationError(401, {}, "bad key", new Headers()), "errKeyInvalid"],
    [new OpenAI.PermissionDeniedError(403, {}, "denied", new Headers()), "errKeyDenied"],
    [new OpenAI.NotFoundError(404, {}, "no model", new Headers()), "errModel"],
    [new OpenAI.RateLimitError(429, {}, "slow down", new Headers()), "errBusy"],
    [new OpenAI.APIConnectionError({ message: "offline" }), "errOffline"],
    [new OpenAI.InternalServerError(500, {}, "oops", new Headers()), "errServer"],
    [new Error("boom"), "errGeneric"],
  ];
  for (const [err, key] of cases) {
    it(`maps ${err.constructor.name} to the "${key}" message`, async () => {
      await assert.rejects(plan(fakeClient(async () => { throw err; })), isFillError(key, err));
    });
  }

  it("names OpenAI when it can't be reached", async () => {
    await assert.rejects(plan(fakeClient(async () => { throw new OpenAI.APIConnectionError({ message: "offline" }); })),
      (e) => e.subs[0] === "OpenAI");
  });
});

describe("listModels", () => {
  const anthropicModel = (id, more = {}) => ({
    id, display_name: id.toUpperCase(), lifecycle: "active", allowed_fallback_models: ["claude-opus-4-8"],
    capabilities: { structured_outputs: { supported: true }, effort: { supported: true, low: { supported: true } } },
    ...more,
  });
  const anthropicClient = (models, seen = {}) => ({
    beta: { models: { list: (params) => { seen.params = params; return models; } } },
  });

  it("lists Claude models that answer in a schema, with what each request may ask for", async () => {
    const seen = {};
    const got = await listModels({ provider: "anthropic", client: anthropicClient([
      anthropicModel("claude-new-6"),
      anthropicModel("claude-small-6", { allowed_fallback_models: [] }),
      anthropicModel("claude-old-3", { capabilities: { structured_outputs: { supported: false } } }),
      anthropicModel("claude-gone-4", { lifecycle: "retired" }),
      anthropicModel("claude-plain-4", { allowed_fallback_models: null,
        capabilities: { structured_outputs: { supported: true }, effort: { supported: false, low: { supported: false } } } }),
    ], seen) });
    assert.deepEqual(got, [
      { id: "claude-new-6", name: "CLAUDE-NEW-6", effort: true, fallback: true },
      { id: "claude-small-6", name: "CLAUDE-SMALL-6", effort: true, fallback: false },
      { id: "claude-plain-4", name: "CLAUDE-PLAIN-4", effort: false, fallback: false },
    ]);
    assert.deepEqual(seen.params.betas, ["server-side-fallback-2026-07-01"]);
  });

  it("lists OpenAI's GPT models for text, newest first, with readable names", async () => {
    const ids = [["gpt-6.2-astra", 30], ["gpt-6-luna", 10], ["gpt-6.2-sol", 20], ["gpt-image-2", 40],
      ["gpt-6.2-astra-2026-11-17", 30], ["gpt-4o-mini-tts", 5], ["text-embedding-3-large", 1], ["gpt-3.5-turbo", 1]];
    const client = { models: { list: () => ids.map(([id, created]) => ({ id, created })) } };
    const got = await listModels({ provider: "openai", client });
    assert.deepEqual(got, [
      { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
      { id: "gpt-6-luna", name: "GPT-6 Luna" },
    ]);
  });

  it("reports errors the way a fill does", async () => {
    const err = new OpenAI.AuthenticationError(401, {}, "bad key", new Headers());
    const client = { models: { list: () => { throw err; } } };
    await assert.rejects(listModels({ provider: "openai", client }), isFillError("errKeyInvalid", err));
  });
});

describe("giving up on a stalled API", () => {
  const LIMIT_MS = 50;
  const stalled = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  const json = (body, init) => new Response(body, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  // The real SDK clients, on a network that stalls at different points.
  const networks = {
    "never answers": (_, { signal }) => stalled(signal),
    "sends headers but no body": async (_, { signal }) =>
      json(new ReadableStream({ start: (c) => { stalled(signal).catch((err) => c.error(err)); } })),
    "asks for a retry much later": async () => json("{}", { status: 503, headers: { "retry-after": "30" } }),
  };
  const calls = {
    "a fill": (options) => planAssignments({ ...options, pageHost: "x", fields: FIELDS }),
    "a model list": listModels,
  };
  /** Fails if `promise` is still pending long after the limit. The timer also keeps Node running. */
  const soon = (promise) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("still waiting")), 2000); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };

  for (const [provider, Sdk] of [["anthropic", Anthropic], ["openai", OpenAI]]) {
    for (const [what, call] of Object.entries(calls)) {
      for (const [how, fetch] of Object.entries(networks)) {
        it(`ends ${what} with "can't reach" when ${provider} ${how}`, async () => {
          const client = new Sdk({ apiKey: "test", fetch });
          await assert.rejects(soon(call({ provider, client, limitMs: LIMIT_MS })),
            (e) => isFillError("errOffline")(e) && e.subs[0] === PROVIDERS[provider].company);
        });
      }
    }
  }

  it("answers before Chrome stops the worker at 5 minutes, but leaves slow models minutes", async (t) => {
    const timeout = t.mock.method(AbortSignal, "timeout");
    const client = { beta: { messages: { create: async () => ({ content: [{ type: "text", text: ANSWER }] }) } } };
    await planAssignments({ client, pageHost: "x", fields: FIELDS });
    const [limit] = timeout.mock.calls[0].arguments;
    assert.ok(limit < 300_000 && limit >= 240_000, String(limit));
  });
});

describe("isOpenAIChatModel", () => {
  for (const id of ["gpt-6.2-astra", "gpt-6-luna", "gpt-4o", "gpt-4.1", "gpt-6.2-sol-mini"]) {
    it(`keeps ${id}`, () => assert.equal(isOpenAIChatModel(id), true));
  }
  for (const id of ["gpt-4", "gpt-4-turbo", "gpt-3.5-turbo", "gpt-4o-2024-08-06", "gpt-4-0613",
    "gpt-4o-audio-preview", "gpt-4o-mini-tts", "gpt-image-1", "gpt-5-codex", "o3", "dall-e-3"]) {
    it(`leaves out ${id}`, () => assert.equal(isOpenAIChatModel(id), false));
  }
});

describe("activeSettings", () => {
  const opus = PROVIDERS.anthropic.models[0];
  it("uses Claude Opus 5.5 when nothing is saved", () => {
    assert.deepEqual(activeSettings({}), { provider: "anthropic", model: opus, apiKey: "" });
  });

  it("keeps a key saved by 1.0.0 and drops a freely typed model", () => {
    assert.deepEqual(activeSettings({ apiKey: "sk-ant-x", model: "claude-3-opus" }),
      { provider: "anthropic", model: opus, apiKey: "sk-ant-x" });
  });

  it("takes the provider from the model, and that provider's key", () => {
    const stored = { model: "gpt-6-luna", apiKey: "sk-ant-x", openaiApiKey: "sk-o" };
    assert.deepEqual(activeSettings(stored), { provider: "openai", model: PROVIDERS.openai.models[3], apiKey: "sk-o" });
  });

  it("finds models from the fetched lists", () => {
    const newer = { id: "gpt-7", name: "GPT-7" };
    const stored = { model: "gpt-7", openaiApiKey: "sk-o", modelLists: { openai: [newer] } };
    assert.deepEqual(activeSettings(stored), { provider: "openai", model: newer, apiKey: "sk-o" });
  });

  it("falls back to the first model offered when even the default is gone", () => {
    const only = { id: "claude-next", name: "Claude Next", effort: true, fallback: true };
    assert.deepEqual(activeSettings({ model: "claude-opus-5-5", modelLists: { anthropic: [only] } }).model, only);
  });

  it("lists each starting model under exactly one provider", () => {
    const ids = Object.values(PROVIDERS).flatMap((p) => p.models.map((m) => m.id));
    assert.equal(new Set(ids).size, ids.length);
  });
});
