#!/usr/bin/env node
/**
 * Automated Node.js unit tests for src/app.js (Camera-Only AI + Output-Only Uno):
 *  1. parseUnoLine() for READY,SENTINELS,UNO, HB,<ms>, PONG, STATUS, ACK_SEQ, DONE_SEQ, ACK_STOP, ACK_TEST, TEST_DONE, ERR
 *  2. formatSeqCommand() never appends durations & outputs SEQ:1,2,3 / SEQ:ALL
 *  3. CH4 unchecked by default, Detect -> Confirm -> Repel Auto Guard transitions, anti-habituation rotation, Human Safety Shield urgent STOP
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_JS_PATH = path.resolve(__dirname, "..", "src", "app.js");
const src = fs.readFileSync(APP_JS_PATH, "utf8");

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
    stepAutoGuard,
    pickRotatedChannels,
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

// 1. Protocol Line Parsing
test("parse READY,SENTINELS,UNO, HB,<ms>, and PONG", () => {
  assert.deepEqual(plain(T.parseUnoLine("READY,SENTINELS,UNO")), {
    type: "READY",
    firmware: "output",
    raw: "READY,SENTINELS,UNO"
  });
  assert.deepEqual(plain(T.parseUnoLine("HB,12345")), {
    type: "HB",
    unoMillis: 12345,
    raw: "HB,12345"
  });
  assert.deepEqual(plain(T.parseUnoLine("PONG")), {
    type: "PONG",
    raw: "PONG"
  });
});

test("parse STATUS,IDLE,SEQ=1,2,3 and ACK/DONE/TEST/ERR lines", () => {
  const st = plain(T.parseUnoLine("STATUS,IDLE,SEQ=1,2,3"));
  assert.equal(st.type, "STATUS");
  assert.equal(st.unoState, "IDLE");
  assert.deepEqual(st.lastSeq, [1, 2, 3]);

  const ack = plain(T.parseUnoLine("ACK,SEQ,1,2,3"));
  assert.equal(ack.type, "ACK_SEQ");
  assert.deepEqual(ack.channels, [1, 2, 3]);

  assert.equal(T.parseUnoLine("DONE,SEQ").type, "DONE_SEQ");
  assert.equal(T.parseUnoLine("ACK,STOP").type, "ACK_STOP");
  assert.equal(T.parseUnoLine("ACK,TEST").type, "ACK_TEST");
  assert.equal(T.parseUnoLine("TEST,DONE").type, "TEST_DONE");

  assert.deepEqual(plain(T.parseUnoLine("ERR,BUSY")), { type: "ERR", code: "BUSY", detail: "", raw: "ERR,BUSY" });
  assert.deepEqual(plain(T.parseUnoLine("ERR,EMPTY_SEQ")), { type: "ERR", code: "EMPTY_SEQ", detail: "", raw: "ERR,EMPTY_SEQ" });
  assert.deepEqual(plain(T.parseUnoLine("ERR,UNKNOWN,FOO")), { type: "ERR", code: "UNKNOWN", detail: "FOO", raw: "ERR,UNKNOWN,FOO" });
});

// 2. formatSeqCommand & selManualDur isolation
test("formatSeqCommand outputs SEQ:1,2,3 / SEQ:ALL and never appends durations", () => {
  assert.equal(T.formatSeqCommand([1, 2, 3]), "SEQ:1,2,3");
  assert.equal(T.formatSeqCommand([1, 2, 3, 4]), "SEQ:ALL");

  T.S.uno.connState = "connected";
  T.S.act.kind = "idle";
  T.S.probs = { Monkey: 0, Birds: 0, Rodents: 0, Human: 0, Normal: 1 };
  T.S.top = "Normal";
  T.S.topVal = 1;
  getEl("selManualDur").value = "10";

  T.fireManualChannels([1, 2, 3], "Quick Scare");
  assert.deepEqual(sentCommands, ["SEQ:1,2,3"]);
});

// 3. CH4 unchecked default, Auto Guard Detect -> Confirm -> Repel, anti-habituation, Human Shield
test("CH4 is unchecked by default and CH1-CH3 are checked", () => {
  assert.equal(T.S.en[1], true);
  assert.equal(T.S.en[2], true);
  assert.equal(T.S.en[3], true);
  assert.equal(T.S.en[4], false);
});

test("anti-habituation rotation does not repeat exact previous combo", () => {
  T.S.en = { 1: true, 2: true, 3: true, 4: false };
  T.S.A.last = [];
  const first = T.pickRotatedChannels(1);
  const second = T.pickRotatedChannels(1);
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.notEqual(second[0], first[0]);
});

test("Auto Guard Detect -> Confirm -> Repel triggers SEQ after 3 pest frames", () => {
  T.S.uno.connState = "connected";
  T.S.act.kind = "idle";
  T.S.act.lastHostSeqAt = 0;
  T.S.mode = "auto";
  T.S.A.phase = "watch";
  T.S.A.streak = 0;
  T.S.A.level = 0;
  T.S.cfg.thr = 0.80;
  T.S.cfg.frames = 3;
  T.S.probs = { Monkey: 0.90, Birds: 0.02, Rodents: 0.02, Human: 0.01, Normal: 0.05 };
  T.S.top = "Monkey";
  T.S.topVal = 0.90;

  T.stepAutoGuard(); // frame 1
  T.stepAutoGuard(); // frame 2
  assert.equal(sentCommands.length, 0);
  T.stepAutoGuard(); // frame 3 -> triggers Level 1 SEQ
  assert.equal(sentCommands.length, 1);
  assert.ok(sentCommands[0].startsWith("SEQ:"));
  assert.equal(T.S.A.phase, "run");
});

test("Human Safety Shield suppresses deterrents and sends urgent STOP", () => {
  T.S.uno.connState = "connected";
  T.S.act.kind = "seq";
  T.S.probs = { Monkey: 0.2, Birds: 0, Rodents: 0, Human: 0.65, Normal: 0.15 };
  T.S.top = "Human";
  T.S.topVal = 0.65;

  assert.equal(T.isHumanBlocking(), true);
  T.fireManualChannels([1, 2], "Manual Fire");
  assert.deepEqual(sentCommands, []);

  T.enforceHumanSafety();
  assert.deepEqual(sentCommands, ["STOP"]);
  assert.equal(T.S.A.phase, "hold");
});

console.log(`\nAll ${passed} Node.js tests passed.`);
process.exit(0);
