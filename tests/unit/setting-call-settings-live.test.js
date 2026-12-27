"use strict";
/**
 * The company's call settings are LIVE's in both modes (owner, 26/12/2026).
 *
 * A call is real whichever mode is on screen and reads its settings on LIVE.
 * An administrator in TEST saved recording, the noise filter or the relay to
 * the TEST schema, was told "Saved", and no real call ever changed. The rule
 * lives in the settings service, so the page, the API and the assistant all
 * follow it.
 */
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(async () => {}), audit: jest.fn(async () => {}) }));

const service = require("../../src/modules/security/setting/setting.service");
const ai = require("../../src/modules/security/setting/setting.ai");
const { audit } = require("../../src/shared/events/emit");
const { CALL_SETTING_KEYS } = require("../../src/modules/smartcomm/smartcomm.call.vocab");

const CONN_ENV = Symbol.for("praxis.conn.env");
const CONN_SCHEMA = Symbol.for("praxis.conn.schema");

/** One connection over two schemas, answering from the one it is pointed at. */
function connection(env, stores) {
  const c = { [CONN_ENV]: env, [CONN_SCHEMA]: env, wrote: [] };
  let schema = env;
  c.query = async (text, params = []) => {
    const set = /^SET search_path = (\w+)/.exec(text);
    if (set) { schema = set[1]; return { rows: [] }; }
    const rows = Object.entries(stores[schema]).map(([k, value]) => {
      const [section, key] = k.split(".");
      return { section, key, value, version: 1, updated_at: null };
    });
    if (/^INSERT INTO setting/.test(text)) {
      const [section, key, value] = params;
      stores[schema][`${section}.${key}`] = JSON.parse(value);
      c.wrote.push(schema);
      return { rows: [{ section, key, value: JSON.parse(value), version: 2 }] };
    }
    if (/^DELETE FROM setting/.test(text)) {
      const k = params.join(".");
      const had = k in stores[schema];
      delete stores[schema][k];
      return { rowCount: had ? 1 : 0 };
    }
    if (/AND key = \$2/.test(text)) return { rows: rows.filter((r) => r.section === params[0] && r.key === params[1]) };
    if (/WHERE section = \$1/.test(text)) return { rows: rows.filter((r) => r.section === params[0]).map(({ section: _s, ...r }) => r) };
    return { rows };
  };
  c.schema = () => schema;
  return c;
}

const stores = () => ({
  live: { "comms.call_recording": { enabled: false }, "comms.channels": { from: "live" }, "finance.regie": { policy_window_days: 7 } },
  sandbox: { "comms.call_recording": { enabled: true }, "comms.channels": { from: "test" }, "finance.regie": { policy_window_days: 30 } },
});

beforeEach(() => jest.clearAllMocks());

test.each(CALL_SETTING_KEYS)("comms.%s saved in TEST is saved where calls read it, and TEST is restored", async (key) => {
  const s = stores();
  const before = JSON.stringify(s.sandbox);
  const c = connection("sandbox", s);
  await service.put(c, { section: "comms", key, value: { enabled: true }, actor: { user_id: "u1" } });
  expect(s.live[`comms.${key}`]).toEqual({ enabled: true });
  expect(JSON.stringify(s.sandbox)).toBe(before);
  expect(c.schema()).toBe("sandbox");
  expect(c[CONN_ENV]).toBe("sandbox");
  expect(audit).toHaveBeenCalledTimes(1);
});

test("the assistant's write follows the same rule", async () => {
  const s = stores();
  const write = ai.writes.find((w) => w.key === "set_setting");
  await write.service(connection("sandbox", s), { section: "comms", key: "call_recording", value: { enabled: true } }, { user_id: "u1" });
  expect(s.live["comms.call_recording"]).toEqual({ enabled: true });
});

test("a refused value leaves the connection on TEST", async () => {
  const c = connection("sandbox", stores());
  await expect(service.put(c, { section: "comms", key: "call_recording", value: "on" })).rejects.toMatchObject({ code: "BAD_VALUE" });
  expect(c.schema()).toBe("sandbox");
});

test("read in TEST, alone, by section or all together, they are LIVE's and the rest is TEST's", async () => {
  const c = connection("sandbox", stores());
  expect((await service.get(c, "comms", "call_recording")).value).toEqual({ enabled: false });
  const section = Object.fromEntries((await service.section(c, "comms")).map((r) => [r.key, r.value]));
  expect(section).toEqual({ call_recording: { enabled: false }, channels: { from: "test" } });
  const all = await service.all(c);
  expect(all.comms.call_recording.value).toEqual({ enabled: false });
  expect(all.comms.channels.value).toEqual({ from: "test" });
  expect(all.finance.regie.value).toEqual({ policy_window_days: 30 });
});

test("every other setting stays in the mode on screen", async () => {
  const s = stores();
  const c = connection("sandbox", s);
  await service.put(c, { section: "comms", key: "channels", value: { from: "changed" } });
  await service.put(c, { section: "finance", key: "call_recording", value: { x: 1 } });
  expect(c.wrote).toEqual(["sandbox", "sandbox"]);
  expect(s.live["comms.channels"]).toEqual({ from: "live" });
});

test("in LIVE nothing moves", async () => {
  const s = stores();
  const c = connection("live", s);
  await service.put(c, { section: "comms", key: "call_recording", value: { enabled: true } });
  expect(c.wrote).toEqual(["live"]);
  expect(await service.remove(c, { section: "comms", key: "call_recording" })).toEqual({ deleted: true });
  expect(s.sandbox["comms.call_recording"]).toEqual({ enabled: true });
});
