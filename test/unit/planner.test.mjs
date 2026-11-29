import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import {
  splitNumber, buildFillItems, parseAssignments, planAssignments, FillError, ROLES,
} from "../../src/planner.js";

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

describe("parseAssignments", () => {
  const fields = [{ field_id: "0:1" }, { field_id: "0:2" }];
  const reply = (assignments, stop_reason = "end_turn") =>
    ({ stop_reason, content: [{ type: "text", text: JSON.stringify({ assignments }) }] });

  it("drops ids that aren't on the page and repeats of the same id", () => {
    const got = parseAssignments(reply([
      { field_id: "0:1", role: "cc_number", part_index: 0 },
      { field_id: "9:9", role: "cvc", part_index: 0 },
      { field_id: "0:1", role: "cvc", part_index: 0 },
      { field_id: "0:2", role: "cvc", part_index: 0 },
    ]), fields);
    assert.deepEqual(got.map((a) => `${a.field_id}=${a.role}`), ["0:1=cc_number", "0:2=cvc"]);
  });

  for (const stop of ["refusal", "max_tokens"]) {
    it(`rejects a ${stop} answer instead of filling from it`, () => {
      assert.throws(() => parseAssignments(reply([], stop), fields), (e) => e instanceof FillError && e.key === "errJudge");
    });
  }

  it("treats an unreadable answer as a failed judgement", () => {
    const unreadable = { stop_reason: "end_turn", content: [{ type: "text", text: "not json" }] };
    assert.throws(() => parseAssignments(unreadable, fields), (e) => e instanceof FillError && e.key === "errJudge");
  });
});

describe("planAssignments", () => {
  const fakeClient = (create) => ({ beta: { messages: { create } } });

  it("sends field descriptions and the hostname, and nothing that looks like card data", async () => {
    let sent;
    const client = fakeClient(async (req) => {
      sent = req;
      return { stop_reason: "end_turn", content: [{ type: "text", text: '{"assignments":[]}' }] };
    });
    await planAssignments({ client, pageHost: "shop.example.com", fields: [{ field_id: "0:1", name: "cn1" }] });
    const body = JSON.parse(sent.messages[0].content);
    assert.deepEqual(body, { page_host: "shop.example.com", fields: [{ field_id: "0:1", name: "cn1" }] });
    assert.deepEqual(sent.output_config.format.schema.properties.assignments.items.properties.role.enum, ROLES);
  });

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
      await assert.rejects(planAssignments({ client, pageHost: "x", fields: [] }),
        (e) => e instanceof FillError && e.key === key && e.cause === err);
    });
  }
});

