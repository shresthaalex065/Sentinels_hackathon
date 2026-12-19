#!/usr/bin/env node
/**
 * Automated Node.js unit tests for src/app.js:
 *  1. PROTOCOL.md serial line parsing (READY, SENSORS, MOTION, STATUS w/ SEQ=1,3,4, ACK,SEQ, DONE,SEQ, IR,DETECTED, SCARE,FIRED, ERR,BUSY)
 *  2. Strict safety gating (never sending SEQ/STOP/TEST to input-only firmware; selManualDur never injected into SEQ)
 *  3. 5-class label mapping (Monkey, Human, Rodents, Birds, Normal) & Human Safety Shield suppression
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_JS_PATH = path.resolve(__dirname, "..", "src", "app.js");
const src = fs.readFileSync(APP_JS_PATH, "utf8");

// Load src/app.js inside a minimal browser-like VM sandbox and expose internal helpers for testing
const sentCommands = [];
const stubElement = () => ({
  textContent: "",
  innerHTML: "",
  value: "5",
  className: "",
  disabled: false,
  checked: false,
  style: {},
  dataset: {},
  classList: {
    _set: new Set(),
    add(...c) { c.forEach((x) => this._set.add(x)); },
    remove(...c) { c.forEach((x) => this._set.delete(x)); },
    toggle(c, f) { if (f === undefined) { this._set.has(c) ? this._set.delete(c) : this._set.add(c); } else if (f) { this._set.add(c); } else { this._set.delete(c); } },
    contains(c) { return this._set.has(c); }
  },
  addEventListener() {},
  appendChild() {},
  setAttribute() {},
  querySelectorAll() { return []; },
  querySelector() { return null; }
});

const elements = new Map();
const getEl = (id) => {
  if (!elements.has(id)) elements.set(id, stubElement());
  return elements.get(id);
};

// Inject a tiny test hook right before the closing `})();` of app.js
const hook = `
  globalThis.__SENTINELS_TEST__ = {
    S,
    unoLink,
    parseUnoLine,
    parseChannels,
    formatSeqCommand,
    mapLabel,
    isHumanBlocking,
    enforceHumanSafety,
    fireManualChannels,
    runHealthTest,
    emergencyStop,
    handleUnoLine
  };
`;
const instrumented = src.replace(/\}\)\(\);\s*$/, hook + "\n})();\n");
assert.ok(instrumented.includes("__SENTINELS_TEST__"), "Failed to instrument src/app.js");

const sandbox = {
  console,
  Math,
  Date,
  Set,
  Map,
  Array,
  Object,
  Number,
  String,
  Boolean,
  JSON,
  TextEncoder,
  TextDecoder,
  URL,
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval: () => {},
  requestAnimationFrame: () => 0,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { serial: { addEventListener() {} }, serviceWorker: { register: async () => {} } },
  document: {
    documentElement: { setAttribute() {} },
    getElementById: getEl,
    createElement: () => stubElement(),
    addEventListener() {},
    querySelectorAll: () => []
  },
  window: {
    addEventListener() {},
    location: { protocol: "http:" }
  },
  globalThis: null
};
sandbox.globalThis = sandbox;
sandbox.window.tmImage = undefined;

vm.runInNewContext(instrumented, sandbox, { filename: "src/app.js" });
const T = sandbox.__SENTINELS_TEST__;

// Spy on unoLink.send so we can verify every command sent (or blocked)
T.unoLink.port = { fake: true };
T.unoLink.closing = false;
T.unoLink.send = (cmd) => {
  sentCommands.push(cmd);
  return true;
};

const plain = (v) => JSON.parse(JSON.stringify(v));

let passed = 0;
function test(name, fn) {
  sentCommands.length = 0;
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// ---------------------------------------------------------------------------
// 1. PROTOCOL.md Serial Line Parsing
// ---------------------------------------------------------------------------
test("parse READY,SENSORS,UNO and READY,SENTINELS,UNO", () => {
  assert.deepEqual(plain(T.parseUnoLine("READY,SENSORS,UNO")), {
    type: "READY",
    firmware: "input",
    raw: "READY,SENSORS,UNO"
  });
  assert.deepEqual(plain(T.parseUnoLine("READY,SENTINELS,UNO")), {
    type: "READY",
    firmware: "full",
    raw: "READY,SENTINELS,UNO"
  });
});

test("parse SENSORS and MOTION lines", () => {
  const s = plain(T.parseUnoLine("SENSORS,PIR_L=0,PIR_R=1,DIST_L=123,DIST_R=-1,IR=1"));
  assert.equal(s.type, "SENSORS");
  assert.deepEqual(s.fields, { PIR_L: "0", PIR_R: "1", DIST_L: "123", DIST_R: "-1", IR: "1" });

  const m = plain(T.parseUnoLine("MOTION,PIR_L=1,PIR_R=0,DIST_L=45,DIST_R=-1"));
  assert.equal(m.type, "MOTION");
  assert.deepEqual(m.fields, { PIR_L: "1", PIR_R: "0", DIST_L: "45", DIST_R: "-1" });
});

test("parse STATUS with comma-containing SEQ=1,3,4 and input STATUS", () => {
  const full = plain(T.parseUnoLine("STATUS,IDLE,PIR_L=0,PIR_R=1,DIST_L=45,DIST_R=-1,SEQ=1,3,4"));
  assert.equal(full.type, "STATUS");
  assert.equal(full.unoState, "IDLE");
  assert.equal(full.inferredFirmware, "full");
  assert.deepEqual(full.fields, { PIR_L: "0", PIR_R: "1", DIST_L: "45", DIST_R: "-1" });
  assert.deepEqual(full.lastSeq, [1, 3, 4]);

  const inp = plain(T.parseUnoLine("STATUS,PIR_L=0,PIR_R=0,DIST_L=123,DIST_R=98,IR=0"));
  assert.equal(inp.type, "STATUS");
  assert.equal(inp.unoState, null);
  assert.equal(inp.inferredFirmware, "input");
  assert.equal(inp.fields.IR, "0");
});

test("parse ACK,SEQ, DONE,SEQ, IR,DETECTED, SCARE,FIRED, ERR,BUSY", () => {
  const ack = plain(T.parseUnoLine("ACK,SEQ,1,3,4"));
  assert.equal(ack.type, "ACK_SEQ");
  assert.deepEqual(ack.channels, [1, 3, 4]);

  assert.equal(T.parseUnoLine("DONE,SEQ").type, "DONE_SEQ");
  assert.equal(T.parseUnoLine("IR,DETECTED").type, "IR_DETECTED");

  const scare = plain(T.parseUnoLine("SCARE,FIRED,1,2,3,4"));
  assert.equal(scare.type, "SCARE_FIRED");
  assert.deepEqual(scare.channels, [1, 2, 3, 4]);

  const err = T.parseUnoLine("ERR,BUSY");
  assert.equal(err.type, "ERR");
  assert.equal(err.code, "BUSY");
});

// ---------------------------------------------------------------------------
// 2. Strict Safety Gating (Input-Only vs Full + selManualDur isolation)
// ---------------------------------------------------------------------------
test("never send SEQ, STOP, or TEST to input-only firmware", () => {
  T.S.uno.connState = "connected-input";
  T.S.uno.firmware = "input";
  T.S.probs = { Monkey: 0, Birds: 0, Rodents: 0, Human: 0, Normal: 1 };
  T.S.top = "Normal";
  T.S.topVal = 1;

  T.fireManualChannels([1, 3, 4], "Manual Test");
  T.runHealthTest();
  T.emergencyStop();

  assert.deepEqual(sentCommands, [], "No SEQ/TEST/STOP should be sent to input-only firmware");
});

test("selManualDur is never injected into SEQ command on full firmware", () => {
  T.S.uno.connState = "connected-full";
  T.S.uno.firmware = "full";
  T.S.act.kind = "idle";
  T.S.probs = { Monkey: 0, Birds: 0, Rodents: 0, Human: 0, Normal: 1 };
  T.S.top = "Normal";
  T.S.topVal = 1;
  getEl("selManualDur").value = "12";

  T.fireManualChannels([1, 3, 4], "Manual Fire");
  assert.deepEqual(sentCommands, ["SEQ:1,3,4"]);
  assert.equal(T.formatSeqCommand([1, 2, 3, 4]), "SEQ:ALL");
});

// ---------------------------------------------------------------------------
// 3. 5-Class Label Mapping & Human Safety Shield Suppression
// ---------------------------------------------------------------------------
test("5-class label mapping covers Monkey, Human, Rodents, Birds, Normal", () => {
  assert.equal(T.mapLabel("Monkey"), "Monkey");
  assert.equal(T.mapLabel("Macaque"), "Monkey");
  assert.equal(T.mapLabel("Human"), "Human");
  assert.equal(T.mapLabel("Farm Worker"), "Human");
  assert.equal(T.mapLabel("Rodents"), "Rodents");
  assert.equal(T.mapLabel("Rat"), "Rodents");
  assert.equal(T.mapLabel("Birds"), "Birds");
  assert.equal(T.mapLabel("Crow"), "Birds");
  assert.equal(T.mapLabel("Normal"), "Normal");
  assert.equal(T.mapLabel("Empty Field"), "Normal");
  assert.equal(T.mapLabel("UnknownThing"), null);
});

test("Human Safety Shield suppresses deterrents and sends urgent STOP on full firmware", () => {
  T.S.uno.connState = "connected-full";
  T.S.uno.firmware = "full";
  T.S.act.kind = "seq";
  T.S.probs = { Monkey: 0.2, Birds: 0, Rodents: 0, Human: 0.65, Normal: 0.15 };
  T.S.top = "Human";
  T.S.topVal = 0.65;

  assert.equal(T.isHumanBlocking(), true);

  // Manual fire must be blocked
  T.fireManualChannels([1, 2], "Manual Fire");
  assert.deepEqual(sentCommands, []);

  // Enforce human safety must send urgent STOP on full firmware
  T.enforceHumanSafety();
  assert.deepEqual(sentCommands, ["STOP"]);
});

console.log(`\nAll ${passed} Node.js tests passed.`);
process.exit(0);
