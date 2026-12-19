/* ============================================================
   Sentinels of the Field — Camera-Only AI + Arduino Uno Output Link
   Authoritative Protocol: docs/PROTOCOL.md (115200 baud, 8N1)
   - Output-only Arduino Uno R3 controller (READY,SENTINELS,UNO)
   - 5-Class Teachable Machine Vision (Monkey, Birds, Rodents, Human, Normal)
   - Human Safety Shield, Simulation Lock, Anti-Habituation Escalation
   - Zero external URLs, zero CDNs, fully offline-capable
   ============================================================ */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();

  // ---------------- Protocol & Hardware Constants ----------------
  const SERIAL_BAUD = 115200;
  const HANDSHAKE_TIMEOUT_MS = 3000;
  const STALE_TIMEOUT_MS = 6000;      // Uno sends HB,<ms> every 2 s; stale after 6 s silence
  const WRITE_TIMEOUT_MS = 1500;
  const HW_SEQ_MS = 6000;             // Fixed in Sentinels.ino (SEQ_MS = 6000)
  const HW_SEQ_WATCHDOG_MS = 7200;
  const HW_COOLDOWN_MS = 3000;        // Fixed in Sentinels.ino (COOLDOWN_MS = 3000)
  const HW_CYCLE_MIN_MS = 9000;       // 6 s run + 3 s cooldown
  const HW_TEST_MS = 5200;            // 4 * 800 ms + 2000 ms servo sweep
  const HW_TEST_WATCHDOG_MS = 7200;

  // Canonical 5-class order (auto-normalizes Teachable Machine label variants)
  const CLASSES = [
    { key: "Monkey",  label: "Monkey",  icon: "🐒", type: "pest"  },
    { key: "Birds",   label: "Birds",   icon: "🐦", type: "pest"  },
    { key: "Rodents", label: "Rodents", icon: "🐀", type: "pest"  },
    { key: "Human",   label: "Human",   icon: "🧑‍🌾", type: "human" },
    { key: "Normal",  label: "Normal",  icon: "🌿", type: "safe"  }
  ];

  // Authoritative pin & channel map matching Sentinels.ino
  const DEVICES = [
    { id: 1, name: "Alarm Buzzer",        pin: "CH1 · D8",   icon: "🔔", desc: "Acoustic alarm buzzer (Active LOW)",     relay: true  },
    { id: 2, name: "Water Sprayer Pump",  pin: "CH2 · D9",   icon: "💧", desc: "5V pump + 1N4007 flyback diode",        relay: true  },
    { id: 3, name: "LED Strobe Light",    pin: "CH3 · D10",  icon: "💡", desc: "Visual strobe (220–330 Ω if bare)",      relay: true  },
    { id: 4, name: "Ultrasonic Repeller", pin: "CH4 · D11",  icon: "📡", desc: "Reserve / future channel (Active LOW)",  relay: true  },
    { id: 5, name: "Flag & Nozzle Servo", pin: "Servo · A3", icon: "🚩", desc: "Auto-driven during SEQ & TEST (90° home)", relay: false }
  ];

  const SETTINGS_SPEC = [
    { key: "thr",      label: "Pest confirm threshold",    step: 0.01, min: 0.3, max: 0.99 },
    { key: "close",    label: "Close / Red alert level",   step: 0.01, min: 0.5, max: 0.99 },
    { key: "humanThr", label: "Human safe-pause level",    step: 0.05, min: 0.2, max: 0.95 },
    { key: "frames",   label: "Frames to confirm pest",    step: 1,    min: 1,   max: 15   },
    { key: "dwell",    label: "Virtual sim run time (s)",  step: 1,    min: 3,   max: 60   },
    { key: "pause",    label: "Pause before check (s)",    step: 1,    min: 1,   max: 20   },
    { key: "check",    label: "Re-check window (s)",       step: 1,    min: 2,   max: 30   },
    { key: "still",    label: "Still-there % to escalate", step: 5,    min: 10,  max: 90   },
    { key: "clear",    label: "All-clear cooldown (s)",    step: 1,    min: 3,   max: 60   },
    { key: "maxDev",   label: "Max channels per SEQ",      step: 1,    min: 1,   max: 4    }
  ];

  const UNO_STATES = new Set(["IDLE", "RUNNING", "COOLDOWN", "TESTING"]);

  // ---------------- Pure Protocol Parser ----------------
  function parseChannels(str) {
    if (!str) return [];
    const s = String(str).trim().toUpperCase();
    if (s === "-" || s === "") return [];
    if (s === "ALL") return [1, 2, 3, 4];
    const set = new Set();
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch >= "1" && ch <= "4") set.add(Number(ch));
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  function formatSeqCommand(channels) {
    const clean = Array.from(new Set(channels.map(Number).filter((n) => n >= 1 && n <= 4))).sort((a, b) => a - b);
    if (!clean.length) return null;
    if (clean.length === 4) return "SEQ:ALL";
    return "SEQ:" + clean.join(",");
  }

  /**
   * Authoritative line parser for Output-Only Sentinels.ino.
   * Handles READY, HB, PONG, STATUS, ACK, DONE, TEST, and ERR lines.
   */
  function parseUnoLine(rawLine) {
    const line = String(rawLine || "").replace(/\r/g, "").trim();
    if (!line) return null;

    const upper = line.toUpperCase();

    if (upper === "READY,SENTINELS,UNO") return { type: "READY", firmware: "output", raw: line };
    if (upper.startsWith("READY,")) return { type: "READY", firmware: "unknown", raw: line };

    if (upper.startsWith("HB,")) {
      const ms = Number(line.slice(3).trim());
      return { type: "HB", unoMillis: isNaN(ms) ? 0 : ms, raw: line };
    }

    if (upper === "PONG") return { type: "PONG", raw: line };
    if (upper === "DONE,SEQ") return { type: "DONE_SEQ", raw: line };
    if (upper === "ACK,STOP") return { type: "ACK_STOP", raw: line };
    if (upper === "ACK,TEST") return { type: "ACK_TEST", raw: line };
    if (upper === "TEST,DONE") return { type: "TEST_DONE", raw: line };

    if (upper.startsWith("ACK,SEQ,")) {
      const rest = line.slice(8).trim();
      return { type: "ACK_SEQ", channels: parseChannels(rest), rawChannels: rest, raw: line };
    }

    if (upper.startsWith("ERR,")) {
      const parts = line.split(",");
      const code = (parts[1] || "").trim().toUpperCase();
      const detail = parts.slice(2).join(",").trim();
      return { type: "ERR", code, detail, raw: line };
    }

    if (upper.startsWith("STATUS,")) {
      let body = line.slice(7);
      let lastSeqRaw = null;
      const seqIdx = body.toUpperCase().indexOf(",SEQ=");
      if (seqIdx >= 0) {
        lastSeqRaw = body.slice(seqIdx + 5).trim();
        body = body.slice(0, seqIdx);
      } else if (body.toUpperCase().startsWith("SEQ=")) {
        lastSeqRaw = body.slice(4).trim();
        body = "";
      }

      const firstTok = (body.split(",")[0] || "").trim().toUpperCase();
      const unoState = UNO_STATES.has(firstTok) ? firstTok : null;

      return {
        type: "STATUS",
        unoState,
        lastSeq: lastSeqRaw !== null ? parseChannels(lastSeqRaw) : null,
        lastSeqRaw,
        raw: line
      };
    }

    return { type: "UNKNOWN", raw: line };
  }

  // ---------------- Application State (Single Source of Truth) ----------------
  const S = {
    theme: "light",
    mirrored: true,
    probs: { Monkey: 0, Birds: 0, Rodents: 0, Human: 0, Normal: 1 },
    top: "Normal",
    topVal: 1,
    light: "g",              // g | y | r | h
    mode: "manual",          // manual | auto
    simLock: false,
    model: null,
    modelLabels: [],
    modelStatus: "loading",  // loading | ready | missing
    stream: null,

    // Uno Output Link state
    uno: {
      connState: "disconnected", // disconnected | connecting | connected | stale
      unoState: "IDLE",          // IDLE | RUNNING | COOLDOWN | TESTING
      handshakeOk: false,
      lastLineAt: 0,
      lastUnoMillis: 0,
      lastPingSentAt: 0,
      lastPingRttMs: null,
      lastSeqMask: []
    },

    // Active actuator state (physical on Uno, or clearly-labeled virtual simulation)
    act: {
      kind: "idle",        // idle | seq | test | cooldown
      origin: "none",      // none | host | virtual
      channels: [],        // active CH1..CH4
      servoActive: false,
      startedAt: 0,
      endsAt: 0,
      cooldownEndsAt: 0,
      lastHostSeqAt: 0,
      watchdogTimer: null,
      cooldownTimer: null,
      virtualTimers: []
    },

    // CH1-CH3 enabled by default; CH4 (reserve) unchecked by default
    en: { 1: true, 2: true, 3: true, 4: false },

    cfg: {
      thr: 0.80,
      close: 0.90,
      humanThr: 0.50,
      frames: 3,
      dwell: 6,
      pause: 3,
      check: 5,
      still: 30,
      clear: 12,
      maxDev: 3
    },

    // Auto Guard escalation state machine
    A: {
      phase: "watch", // watch | run | pause | check | clear | hold
      level: 0,
      phaseStart: 0,
      end: 0,
      devs: [],
      last: [],
      streak: 0,
      hits: 0,
      n: 0
    },

    logFilter: "all"
  };

  let LOG = [];
  try {
    const saved = JSON.parse(localStorage.getItem("sentinels_log_v3") || "[]");
    if (Array.isArray(saved)) LOG = saved;
  } catch (_) {}

  // ---------------- Logging & Banners ----------------
  function persistLog() {
    for (let tries = 0; tries < 4; tries++) {
      try {
        localStorage.setItem("sentinels_log_v3", JSON.stringify(LOG));
        return;
      } catch (_) {
        if (LOG.length <= 20) return;
        LOG.length = Math.floor(LOG.length / 2);
      }
    }
  }

  function log(msg, cat = "info") {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    LOG.unshift({ ts, msg, cat });
    if (LOG.length > 400) LOG.length = 400;
    persistLog();
    renderLog();
  }

  function renderLog() {
    const el = $("logBox");
    if (!el) return;
    const filtered = S.logFilter === "all" ? LOG : LOG.filter((e) => e.cat === S.logFilter);
    el.textContent = filtered.length
      ? filtered.map((e) => `[${e.ts}] ${e.msg}`).join("\n")
      : "No log entries yet.";
  }

  function showBanner(msg, kind = "error") {
    const b = $("alertBanner");
    if (!b) return;
    b.className = "alert-banner show " + kind;
    $("alertText").textContent = msg;
    if (kind === "error") log("[ALERT] " + msg, "alert");
  }

  function hideBanner(onlyKind = null) {
    const b = $("alertBanner");
    if (!b) return;
    if (onlyKind && !b.classList.contains(onlyKind)) return;
    b.className = "alert-banner";
  }

  function setPill(id, text, cls) {
    const el = $(id);
    if (!el) return;
    el.className = "pill " + cls;
    el.innerHTML = `<span class="dot"></span>${text}`;
  }

  // ---------------- Web Serial Transport (UnoLink) ----------------
  class UnoLink {
    constructor(onLine, onStateChange) {
      this.onLine = onLine;
      this.onStateChange = onStateChange;
      this.port = null;
      this.reader = null;
      this.writer = null;
      this.readLoopPromise = null;
      this.writeChain = Promise.resolve();
      this.writePendingCount = 0;
      this.transitioning = false;
      this.closing = false;
      this.abortCtrl = null;
      this.handshakeTimer = null;
      this.healthTimer = null;
    }

    isSupported() {
      return typeof navigator !== "undefined" && "serial" in navigator;
    }

    isConnected() {
      return this.port !== null && !this.closing &&
        (S.uno.connState === "connected" || S.uno.connState === "stale");
    }

    async connect() {
      if (this.transitioning) return false;
      if (this.port) return true;

      if (!this.isSupported()) {
        const msg = "Use Chrome or Edge on desktop; Web Serial is not available in this browser. Virtual mode remains active.";
        showBanner(msg, "warn");
        log("[HW] " + msg, "serial");
        return false;
      }

      this.transitioning = true;
      this.closing = false;
      S.uno.connState = "connecting";
      S.uno.handshakeOk = false;
      S.uno.lastLineAt = 0;
      this.onStateChange();

      try {
        const port = await navigator.serial.requestPort();
        await port.open({
          baudRate: SERIAL_BAUD,
          dataBits: 8,
          stopBits: 1,
          parity: "none"
        });

        this.port = port;
        this.writer = port.writable ? port.writable.getWriter() : null;
        this.abortCtrl = new AbortController();

        if (navigator.serial && typeof navigator.serial.addEventListener === "function") {
          navigator.serial.addEventListener("disconnect", (ev) => {
            if (ev.target === this.port) {
              log("[HW] USB cable disconnected", "serial");
              showBanner("Arduino Uno disconnected (USB unplugged). Plug back in and click Connect Uno.", "warn");
              this.disconnect("unplug");
            }
          }, { signal: this.abortCtrl.signal });
        }

        this.readLoopPromise = this._readLoop(port);
        log(`[HW] Serial port opened (${SERIAL_BAUD} baud, 8N1) — waiting for READY…`, "serial");

        this._clearTimers();
        this.handshakeTimer = setTimeout(() => {
          if (!this.port || this.closing) return;
          if (!S.uno.handshakeOk) {
            log("[HW] No READY within 3 s — probing with PING & STATUS?", "serial");
            S.uno.lastPingSentAt = Date.now();
            this.send("PING");
            this.send("STATUS?");
          }
        }, HANDSHAKE_TIMEOUT_MS);

        this.healthTimer = setInterval(() => this._healthTick(), 1000);

        this.transitioning = false;
        this.onStateChange();
        return true;
      } catch (e) {
        this.transitioning = false;
        S.uno.connState = "disconnected";
        if (e && e.name === "NotFoundError") {
          log("[HW] No serial port selected — staying in Virtual mode", "serial");
        } else if (e && e.name === "NetworkError") {
          showBanner("Serial port is busy. Close the Arduino IDE Serial Monitor and try again.", "error");
        } else {
          showBanner("Could not connect to Arduino Uno: " + (e ? e.message : String(e)), "error");
        }
        this.onStateChange();
        return false;
      }
    }

    async _readLoop(port) {
      if (!port.readable) return;
      const decoder = new TextDecoder();
      let buffer = "";
      const reader = port.readable.getReader();
      this.reader = reader;

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          buffer += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const raw = buffer.slice(0, nl).replace(/\r$/, "");
            buffer = buffer.slice(nl + 1);
            if (raw.trim().length > 0) {
              try {
                this.onLine(raw);
              } catch (handlerErr) {
                log("[HW] Line parse warning: " + handlerErr.message, "serial");
              }
            }
          }
        }
      } catch (err) {
        if (!this.closing) {
          log("[HW] Serial read error: " + (err ? err.message : String(err)), "serial");
          showBanner("Lost connection to Arduino Uno (" + (err ? err.message : "read error") + ").", "warn");
        }
      } finally {
        try { reader.releaseLock(); } catch (_) {}
        if (this.reader === reader) this.reader = null;
        if (!this.closing && this.port === port) {
          this.disconnect("stream-ended");
        }
      }
    }

    _healthTick() {
      if (!this.port || this.closing) return;
      const now = Date.now();
      if (S.uno.lastLineAt > 0 && (now - S.uno.lastLineAt) > STALE_TIMEOUT_MS) {
        if (S.uno.connState !== "stale") {
          S.uno.connState = "stale";
          log("[ALERT] [HW] Uno heartbeat stale (> 6 s without serial data)", "alert");
          this.onStateChange();
        }
      }
    }

    _writeWithTimeout(writer, bytes) {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Serial write timeout")), WRITE_TIMEOUT_MS);
        writer.write(bytes).then(
          () => { clearTimeout(t); resolve(); },
          (err) => { clearTimeout(t); reject(err); }
        );
      });
    }

    async send(cmd, { urgent = false, quiet = false } = {}) {
      const clean = String(cmd || "").trim();
      if (!clean) return false;
      if (!this.port || !this.writer || this.closing) return false;

      if (!urgent && this.writePendingCount >= 6) {
        if (!quiet) log(`[HW] Dropped TX (${clean}) — write queue busy`, "serial");
        return false;
      }

      const bytes = enc.encode(clean + "\n");

      // Urgent STOP bypasses any stalled queue so Emergency Stop & Human Shield never hang
      if (urgent) {
        try {
          if (!quiet) log("[HW] TX " + clean + " (URGENT)", "serial");
          await this._writeWithTimeout(this.writer, bytes);
          return true;
        } catch (err) {
          log("[HW] Urgent TX failed (" + clean + "): " + err.message, "alert");
          return false;
        }
      }

      this.writePendingCount++;
      const run = async () => {
        try {
          if (!this.port || !this.writer || this.closing) return false;
          if (!quiet) log("[HW] TX " + clean, "serial");
          await this._writeWithTimeout(this.writer, bytes);
          return true;
        } catch (err) {
          log("[HW] TX error (" + clean + "): " + err.message, "alert");
          return false;
        } finally {
          this.writePendingCount = Math.max(0, this.writePendingCount - 1);
        }
      };

      const next = this.writeChain.then(run, run);
      this.writeChain = next.catch(() => {});
      return next;
    }

    _clearTimers() {
      if (this.handshakeTimer) { clearTimeout(this.handshakeTimer); this.handshakeTimer = null; }
      if (this.healthTimer) { clearInterval(this.healthTimer); this.healthTimer = null; }
    }

    async disconnect(reason = "user") {
      if (this.closing) return;
      if (!this.port && S.uno.connState === "disconnected") return;

      this.closing = true;
      this.transitioning = true;
      this._clearTimers();

      if (this.abortCtrl) {
        try { this.abortCtrl.abort(); } catch (_) {}
        this.abortCtrl = null;
      }

      const port = this.port;

      if (reason === "user" && this.writer) {
        try {
          await this._writeWithTimeout(this.writer, enc.encode("STOP\n"));
        } catch (_) {}
      }

      if (this.reader) {
        try { await this.reader.cancel(); } catch (_) {}
      }
      if (this.readLoopPromise) {
        try {
          await Promise.race([this.readLoopPromise, new Promise((r) => setTimeout(r, 400))]);
        } catch (_) {}
        this.readLoopPromise = null;
      }

      if (this.writer) {
        try { this.writer.releaseLock(); } catch (_) {}
        this.writer = null;
      }

      if (port) {
        try { await port.close(); } catch (_) {}
      }

      this.port = null;
      this.writePendingCount = 0;
      this.writeChain = Promise.resolve();

      clearActuatorState();
      if (S.mode === "auto") {
        S.mode = "manual";
        Object.assign(S.A, { phase: "watch", level: 0, streak: 0, devs: [] });
      }

      S.uno.connState = "disconnected";
      S.uno.unoState = "IDLE";
      S.uno.handshakeOk = false;
      S.uno.lastLineAt = 0;
      S.uno.lastUnoMillis = 0;
      S.uno.lastPingRttMs = null;

      this.closing = false;
      this.transitioning = false;
      log(`[HW] Disconnected (${reason}) — Virtual mode active`, "serial");
      this.onStateChange();
    }
  }

  const unoLink = new UnoLink(handleUnoLine, () => paint());

  // ---------------- Actuator & Sequence State Helpers ----------------
  function clearActuatorState() {
    const a = S.act;
    if (a.watchdogTimer) { clearTimeout(a.watchdogTimer); a.watchdogTimer = null; }
    if (a.cooldownTimer) { clearTimeout(a.cooldownTimer); a.cooldownTimer = null; }
    a.virtualTimers.forEach(clearTimeout);
    a.virtualTimers = [];
    a.kind = "idle";
    a.origin = "none";
    a.channels = [];
    a.servoActive = false;
    a.startedAt = 0;
    a.endsAt = 0;
  }

  function enterCooldown(durationMs = HW_COOLDOWN_MS) {
    const a = S.act;
    if (a.watchdogTimer) { clearTimeout(a.watchdogTimer); a.watchdogTimer = null; }
    if (a.cooldownTimer) { clearTimeout(a.cooldownTimer); a.cooldownTimer = null; }
    const now = Date.now();
    a.kind = "cooldown";
    a.channels = [];
    a.servoActive = false;
    a.startedAt = now;
    a.endsAt = now + durationMs;
    a.cooldownEndsAt = a.endsAt;
    S.uno.unoState = "COOLDOWN";

    a.cooldownTimer = setTimeout(() => {
      if (S.act.kind === "cooldown") {
        S.act.kind = "idle";
        S.act.origin = "none";
        S.uno.unoState = "IDLE";
        paint();
      }
    }, durationMs);
  }

  function beginTrackedSequence(channels, origin, durationMs = HW_SEQ_MS) {
    const a = S.act;
    if (a.watchdogTimer) { clearTimeout(a.watchdogTimer); a.watchdogTimer = null; }
    if (a.cooldownTimer) { clearTimeout(a.cooldownTimer); a.cooldownTimer = null; }
    const now = Date.now();
    a.kind = "seq";
    a.origin = origin;
    a.channels = channels.slice();
    a.servoActive = true;
    a.startedAt = now;
    a.endsAt = now + durationMs;
    if (origin === "host") a.lastHostSeqAt = now;
    S.uno.unoState = "RUNNING";

    a.watchdogTimer = setTimeout(() => {
      if (S.act.kind === "seq" && S.act.origin === origin) {
        log("[HW] Sequence watchdog elapsed (DONE,SEQ not seen) — entering cooldown", "serial");
        enterCooldown(HW_COOLDOWN_MS);
        paint();
      }
    }, origin === "virtual" ? durationMs : HW_SEQ_WATCHDOG_MS);
  }

  function beginTrackedTest(origin) {
    const a = S.act;
    if (a.watchdogTimer) { clearTimeout(a.watchdogTimer); a.watchdogTimer = null; }
    const now = Date.now();
    a.kind = "test";
    a.origin = origin;
    a.channels = [];
    a.servoActive = false;
    a.startedAt = now;
    a.endsAt = now + HW_TEST_MS;
    S.uno.unoState = "TESTING";

    a.watchdogTimer = setTimeout(() => {
      if (S.act.kind === "test") {
        log("[HW] Health test watchdog elapsed — resetting to IDLE", "serial");
        clearActuatorState();
        S.uno.unoState = "IDLE";
        paint();
      }
    }, HW_TEST_WATCHDOG_MS);
  }

  // ---------------- Incoming Uno Line Handler ----------------
  function markUnoAlive() {
    S.uno.lastLineAt = Date.now();
    if (unoLink.port || S.uno.connState !== "disconnected") {
      S.uno.connState = "connected";
    }
  }

  function handleUnoLine(rawLine) {
    const msg = parseUnoLine(rawLine);
    if (!msg) return;

    if (msg.type === "READY") {
      clearActuatorState();
      S.uno.handshakeOk = false;
      S.uno.unoState = "IDLE";
      markUnoAlive();
      log(`[HW] RX ${msg.raw} — Output Controller ready`, "serial");

      S.uno.lastPingSentAt = Date.now();
      unoLink.send("PING");
      unoLink.send("STATUS?");
      paint();
      return;
    }

    markUnoAlive();

    if (msg.type === "HB") {
      S.uno.lastUnoMillis = msg.unoMillis;
      paint();
      return;
    }

    if (msg.type === "PONG") {
      S.uno.handshakeOk = true;
      if (S.uno.lastPingSentAt > 0) {
        S.uno.lastPingRttMs = Math.max(0, Date.now() - S.uno.lastPingSentAt);
        S.uno.lastPingSentAt = 0;
        log(`[HW] RX PONG (${S.uno.lastPingRttMs} ms)`, "serial");
      } else {
        log("[HW] RX PONG", "serial");
      }
      paint();
      return;
    }

    if (msg.type === "STATUS") {
      S.uno.handshakeOk = true;
      if (msg.unoState) {
        S.uno.unoState = msg.unoState;
        if (msg.unoState === "IDLE" && (S.act.kind === "seq" || S.act.kind === "test")) {
          clearActuatorState();
        }
      }
      if (msg.lastSeq !== null) S.uno.lastSeqMask = msg.lastSeq;
      paint();
      return;
    }

    if (msg.type === "ACK_SEQ") {
      const chs = msg.channels.length ? msg.channels : S.act.channels;
      beginTrackedSequence(chs, "host", HW_SEQ_MS);
      log(`[HW] RX ${msg.raw} — relays active for 6 s`, "serial");
      paint();
      return;
    }

    if (msg.type === "DONE_SEQ") {
      log("[HW] RX DONE,SEQ — relays OFF, servo home, entering 3 s cooldown", "serial");
      enterCooldown(HW_COOLDOWN_MS);
      if (S.mode === "auto" && S.A.phase === "run") {
        const now = Date.now();
        S.A.phase = "pause";
        S.A.phaseStart = now;
        S.A.end = now + Math.max(S.cfg.pause, 3) * 1000;
      }
      paint();
      return;
    }

    if (msg.type === "ACK_STOP") {
      clearActuatorState();
      S.uno.unoState = "IDLE";
      log("[HW] RX ACK,STOP — all relays OFF, servo home", "serial");
      paint();
      return;
    }

    if (msg.type === "ACK_TEST") {
      beginTrackedTest("host");
      log(`[HW] RX ${msg.raw} — sequential health test running (~5.2 s)`, "serial");
      paint();
      return;
    }

    if (msg.type === "TEST_DONE") {
      clearActuatorState();
      S.uno.unoState = "IDLE";
      log("[HW] RX TEST,DONE — health test finished", "serial");
      paint();
      return;
    }

    if (msg.type === "ERR") {
      if (msg.code === "BUSY") {
        log("[ALERT] [HW] RX ERR,BUSY — Uno is currently running a sequence or test; waiting", "alert");
        paint();
        return;
      }
      log(`[ALERT] [HW] RX ${msg.raw}`, "alert");
      paint();
      return;
    }

    log(`[HW] RX ${msg.raw}`, "serial");
  }

  // ---------------- Anti-Habituation & Deterrence Triggers ----------------
  function getCheckedRelayChannels() {
    return DEVICES.filter((d) => d.relay && S.en[d.id]).map((d) => d.id);
  }

  function pickRotatedChannels(level) {
    const en = DEVICES.filter((d) => d.relay && S.en[d.id]);
    if (!en.length) return [];
    const count = Math.min(Math.max(1, level), S.cfg.maxDev, en.length);
    let pool = en.filter((d) => !S.A.last.includes(d.id));
    if (pool.length < count) pool = en;
    const chosen = pool.slice().sort(() => Math.random() - 0.5).slice(0, count).map((d) => d.id).sort((a, b) => a - b);

    // Avoid repeating the exact previous combo when other combinations exist
    if (
      en.length > count &&
      S.A.last.length === chosen.length &&
      chosen.every((v, idx) => v === S.A.last[idx])
    ) {
      const alt = en.filter((d) => !chosen.includes(d.id));
      if (alt.length > 0) {
        chosen[chosen.length - 1] = alt[0].id;
        chosen.sort((a, b) => a - b);
      }
    }

    S.A.last = chosen.slice();
    return chosen;
  }

  function isHardwareCooldownClear() {
    const now = Date.now();
    if (S.act.kind === "seq" || S.act.kind === "test") return false;
    if (S.act.kind === "cooldown" && now < S.act.cooldownEndsAt) return false;
    if (S.act.lastHostSeqAt > 0 && (now - S.act.lastHostSeqAt) < HW_CYCLE_MIN_MS) return false;
    return true;
  }

  function triggerAutoDeterrence(pestName, pct) {
    if (isHumanBlocking()) {
      enforceHumanSafety();
      return;
    }

    const level = Math.max(1, S.A.level || 1);
    const channels = pickRotatedChannels(level);
    if (!channels.length) {
      log("[AI] Auto Guard: no relay channels enabled", "alert");
      return;
    }

    const conn = S.uno.connState;

    if (conn === "stale") {
      log("[ALERT] Uno link is stale (> 6 s no data) — suppressed firing SEQ for safety", "alert");
      return;
    }

    if (conn === "connected") {
      if (!isHardwareCooldownClear()) {
        log("[HW] Sequence/cooldown already active — skipping duplicate SEQ", "serial");
        return;
      }
      const cmd = formatSeqCommand(channels);
      if (!cmd) return;
      S.A.level = level;
      S.A.devs = channels;
      S.A.phase = "run";
      S.A.phaseStart = Date.now();
      S.A.end = Date.now() + HW_SEQ_MS;
      beginTrackedSequence(channels, "host", HW_SEQ_MS);
      unoLink.send(cmd);
      log(`[ALERT] Auto Level ${level} fired ${cmd} for ${pestName} (${pct}%)`, "alert");
      return;
    }

    // Virtual / disconnected mode: clearly labeled UI simulation
    if (S.act.kind !== "idle") return;
    const simMs = Math.max(3, S.cfg.dwell) * 1000;
    S.A.level = level;
    S.A.devs = channels;
    S.A.phase = "run";
    S.A.phaseStart = Date.now();
    S.A.end = Date.now() + simMs;
    beginTrackedSequence(channels, "virtual", simMs);
    log(`[AI] [virtual] Auto Level ${level} simulated CH ${channels.join(",")} for ${pestName} (${pct}%)`, "alert");
  }

  // ---------------- Manual Deterrent Controls ----------------
  function explainStaleBlocked(actionLabel) {
    const msg = `Uno connection is stale (> 6 s without data). ${actionLabel} blocked for safety — check USB cable or reconnect.`;
    showBanner(msg, "error");
    log("[ALERT] Blocked " + actionLabel + " — Uno connection stale", "alert");
  }

  function fireManualChannels(channels, label) {
    if (isHumanBlocking()) {
      showBanner("Human detected in field — deterrents are locked OFF for safety.", "safety");
      log(`[ALERT] Blocked ${label} — Human safety shield active`, "alert");
      return;
    }
    const clean = Array.from(new Set(channels.map(Number).filter((n) => n >= 1 && n <= 4))).sort((a, b) => a - b);
    if (!clean.length) {
      log(`[SYS] No channels selected for ${label}`, "info");
      showBanner("Enable at least one relay channel (CH1–CH4) before firing.", "warn");
      return;
    }

    const conn = S.uno.connState;
    if (conn === "connecting") {
      showBanner("Uno is still connecting — wait for handshake before firing.", "warn");
      return;
    }
    if (conn === "stale") {
      explainStaleBlocked(label);
      return;
    }

    if (conn === "connected") {
      if (S.act.kind === "seq" || S.act.kind === "test") {
        showBanner("Uno is busy running an active sequence/test. Wait for DONE or press EMERGENCY STOP.", "warn");
        log(`[HW] Skipped ${label} — Uno busy (${S.act.kind})`, "serial");
        return;
      }
      if (S.act.kind === "cooldown" && Date.now() < S.act.cooldownEndsAt) {
        const left = Math.ceil((S.act.cooldownEndsAt - Date.now()) / 1000);
        showBanner(`Hardware cooldown active (${left}s left) before next sequence.`, "warn");
        return;
      }
      const cmd = formatSeqCommand(clean);
      beginTrackedSequence(clean, "host", HW_SEQ_MS);
      unoLink.send(cmd);
      log(`[ALERT] Manual ${label} -> ${cmd} (firmware fixed 6 s)`, "alert");
      paint();
      return;
    }

    // Disconnected => clearly labeled local Virtual Simulation using selManualDur
    const sec = Number($("selManualDur").value) || 5;
    beginTrackedSequence(clean, "virtual", sec * 1000);
    log(`[SYS] [virtual] ${label}: CH ${clean.join(",")} for ${sec}s (no hardware connected)`, "info");
    paint();
  }

  function runHealthTest() {
    if (isHumanBlocking()) {
      showBanner("Health Test blocked while a person is in view.", "safety");
      return;
    }
    const conn = S.uno.connState;
    if (conn === "stale") {
      explainStaleBlocked("TEST");
      return;
    }
    if (conn === "connecting") {
      showBanner("Wait for Uno connection to finish before running Health Test.", "warn");
      return;
    }

    if (conn === "connected") {
      if (S.act.kind === "seq" || S.act.kind === "test") {
        showBanner("Uno is already busy — wait for current sequence/test to finish or press STOP.", "warn");
        return;
      }
      beginTrackedTest("host");
      unoLink.send("TEST");
      log("[HW] Requested sequential Health Test (CH1->CH4 800 ms each + 2 s servo)", "serial");
      paint();
      return;
    }

    // Virtual simulation
    clearActuatorState();
    beginTrackedTest("virtual");
    log("[SYS] [virtual] Health Test started (no hardware connected)", "info");
    [1, 2, 3, 4].forEach((ch, idx) => {
      S.act.virtualTimers.push(setTimeout(() => {
        if (S.act.kind !== "test") return;
        S.act.channels = [ch];
        S.act.servoActive = false;
        paint();
      }, idx * 800));
    });
    S.act.virtualTimers.push(setTimeout(() => {
      if (S.act.kind !== "test") return;
      S.act.channels = [];
      S.act.servoActive = true;
      paint();
    }, 3200));
    S.act.virtualTimers.push(setTimeout(() => {
      if (S.act.kind !== "test") return;
      clearActuatorState();
      log("[SYS] [virtual] Health Test complete", "info");
      paint();
    }, HW_TEST_MS));
    paint();
  }

  function emergencyStop() {
    clearActuatorState();
    if (S.mode === "auto") S.mode = "manual";
    Object.assign(S.A, { phase: "watch", level: 0, streak: 0, devs: [] });

    if (unoLink.port && !unoLink.closing) {
      unoLink.send("STOP", { urgent: true });
      log("[ALERT] 🛑 EMERGENCY STOP — urgent STOP sent to Uno; timers cleared", "alert");
    } else {
      log("[ALERT] 🛑 EMERGENCY STOP — local timers & virtual outputs cleared", "alert");
    }
    paint();
  }

  // ---------------- Human Safety & Auto Guard State Machine ----------------
  function isHumanBlocking() {
    return S.probs.Human >= S.cfg.humanThr || (S.top === "Human" && S.topVal >= S.cfg.humanThr);
  }

  function enforceHumanSafety() {
    const now = Date.now();
    showBanner("Human detected in field — all deterrents paused automatically for safety.", "safety");

    if ((S.uno.connState === "connected" || S.uno.connState === "stale") &&
        (S.act.kind === "seq" || S.act.kind === "test")) {
      clearActuatorState();
      unoLink.send("STOP", { urgent: true });
      log("[ALERT] 🧑‍🌾 Human safety shield triggered — sent urgent STOP to Uno", "alert");
    } else if (S.act.origin === "virtual" && S.act.kind !== "idle") {
      clearActuatorState();
      log("[ALERT] 🧑‍🌾 Human safety shield — stopped virtual simulation", "alert");
    }

    if (S.mode === "auto") {
      S.A.streak = 0;
      if (S.A.phase !== "hold") {
        S.A.phase = "hold";
        S.A.phaseStart = now;
        log("[ALERT] 🧑‍🌾 Human in view — Auto Guard entered safety hold", "alert");
      }
      S.A.end = now + 3000;
    }
  }

  function updateLight() {
    const p = S.probs;
    let top = "Normal";
    let topVal = 0;
    for (const c of CLASSES) {
      if (p[c.key] > topVal) { topVal = p[c.key]; top = c.key; }
    }
    S.top = top;
    S.topVal = topVal;

    const pestMax = Math.max(p.Monkey, p.Birds, p.Rodents);
    let st = "g";
    if (isHumanBlocking()) st = "h";
    else if (pestMax >= S.cfg.close) st = "r";
    else if (pestMax >= 0.45 && top !== "Normal") st = "y";

    if (st !== S.light) {
      S.light = st;
      const names = { g: "GREEN (Clear)", y: "YELLOW (Watch)", r: "RED (Close Threat)", h: "HUMAN SAFE HOLD" };
      log("[AI] Status Light: " + names[st], st === "g" ? "info" : "alert");
    }
  }

  function stepAutoGuard() {
    const now = Date.now();

    if (isHumanBlocking()) {
      enforceHumanSafety();
      return;
    } else {
      hideBanner("safety");
    }

    if (S.mode !== "auto") return;

    const A = S.A;
    const c = S.cfg;
    const p = S.probs;
    const pestMax = Math.max(p.Monkey, p.Birds, p.Rodents);
    const pestDetected = pestMax >= c.thr;

    if (A.phase === "hold") {
      if (now >= A.end) {
        A.phase = "watch";
        A.level = 0;
        log("[AI] Human clear — Auto Guard resumed watching", "info");
      }
    } else if (A.phase === "watch") {
      A.streak = pestDetected ? A.streak + 1 : 0;
      if (A.streak >= c.frames) {
        A.level = 1;
        A.streak = 0;
        triggerAutoDeterrence(S.top, Math.round(pestMax * 100));
      }
    } else if (A.phase === "run") {
      if (now >= A.end && S.act.kind !== "seq") {
        A.phase = "pause";
        A.phaseStart = now;
        A.end = now + Math.max(c.pause, S.uno.connState === "connected" ? 3 : c.pause) * 1000;
        log("[AI] Auto Guard: pausing before re-checking field", "info");
      }
    } else if (A.phase === "pause") {
      if (now >= A.end) {
        A.phase = "check";
        A.phaseStart = now;
        A.end = now + c.check * 1000;
        A.hits = 0;
        A.n = 0;
      }
    } else if (A.phase === "check") {
      A.n++;
      if (pestDetected) A.hits++;
      if (now >= A.end) {
        const pct = Math.round((100 * A.hits) / Math.max(1, A.n));
        if (pct >= c.still) {
          const enCount = DEVICES.filter((d) => d.relay && S.en[d.id]).length;
          const maxL = Math.min(c.maxDev, Math.max(1, enCount));
          if (A.level < maxL) A.level++;
          log(`[ALERT] Re-check: pest still present (${pct}% frames) -> escalating to Level ${A.level}`, "alert");
          triggerAutoDeterrence(S.top, Math.round(pestMax * 100));
        } else {
          log(`[AI] Re-check: field looks clear (${pct}% frames) -> cooling down`, "info");
          A.phase = "clear";
          A.phaseStart = now;
          A.end = now + c.clear * 1000;
          A.streak = 0;
        }
      }
    } else if (A.phase === "clear") {
      A.streak = pestDetected ? A.streak + 1 : 0;
      if (A.streak >= c.frames) {
        A.level = 1;
        A.streak = 0;
        log("[ALERT] Pest returned during cooldown — restarting Level 1", "alert");
        triggerAutoDeterrence(S.top, Math.round(pestMax * 100));
      } else if (now >= A.end) {
        A.phase = "watch";
        A.level = 0;
        log("[AI] Cooldown complete — standing guard", "info");
      }
    }
  }

  // ---------------- Offline Teachable Machine 5-Class Vision ----------------
  function mapLabel(raw) {
    const t = String(raw || "").trim().toLowerCase();
    if (t.includes("monkey") || t.includes("ape") || t.includes("macaque")) return "Monkey";
    if (t.includes("human") || t.includes("person") || t.includes("farmer") || t.includes("worker")) return "Human";
    if (t.includes("rodent") || t.includes("rat") || t.includes("mouse") || t.includes("mice")) return "Rodents";
    if (t.includes("bird") || t.includes("crow") || t.includes("pigeon") || t.includes("sparrow")) return "Birds";
    if (t.includes("normal") || t.includes("empty") || t.includes("background") || t.includes("clear") || t.includes("none")) return "Normal";
    return null;
  }

  let visionCanvas = null;
  let lastVisionErrAt = 0;

  function captureVideoFrameCanvas(video, size) {
    if (!visionCanvas) visionCanvas = document.createElement("canvas");
    if (visionCanvas.width !== size || visionCanvas.height !== size) {
      visionCanvas.width = size;
      visionCanvas.height = size;
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const side = Math.min(vw, vh);
    const sx = Math.max(0, (vw - side) / 2);
    const sy = Math.max(0, (vh - side) / 2);
    const ctx = visionCanvas.getContext("2d");
    ctx.save();
    ctx.clearRect(0, 0, size, size);
    if (S.mirrored) {
      ctx.translate(size, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
    ctx.restore();
    return visionCanvas;
  }

  async function ensureCpuFallback(reason) {
    if (!window.tf || typeof window.tf.setBackend !== "function") return false;
    if (typeof window.tf.getBackend === "function" && window.tf.getBackend() === "cpu") return false;
    try {
      await window.tf.setBackend("cpu");
      await window.tf.ready();
      log(`[AI] Switched TFJS backend to CPU (${reason})`, "info");
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadModel() {
    S.modelStatus = "loading";
    setPill("pillModel", "AI: Loading…", "wait");

    if (typeof window.tmImage === "undefined") {
      S.modelStatus = "missing";
      setPill("pillModel", "AI: Missing lib/", "wait");
      log("[AI] Local ./lib/teachablemachine-image.min.js not found — Simulator still works", "alert");
      showBanner("Local AI library missing (./lib/teachablemachine-image.min.js). Simulator still works.", "error");
      paint();
      return;
    }

    try {
      if (window.tf && typeof window.tf.ready === "function") {
        await window.tf.ready();
      }
      let model;
      try {
        model = await window.tmImage.load("./model/model.json", "./model/metadata.json");
      } catch (firstErr) {
        const switched = await ensureCpuFallback(firstErr.message);
        if (!switched) throw firstErr;
        model = await window.tmImage.load("./model/model.json", "./model/metadata.json");
      }
      S.model = model;
      S.modelLabels = typeof model.getClassLabels === "function" ? model.getClassLabels() : [];
      S.modelStatus = "ready";
      const backend = window.tf && typeof window.tf.getBackend === "function" ? window.tf.getBackend() : "unknown";
      setPill("pillModel", `AI: Ready (${S.modelLabels.length || 5}-class)`, "ok");
      log(`[AI] Loaded local Teachable Machine model (${backend}): ` + (S.modelLabels.join(", ") || "5 classes"), "info");
    } catch (err) {
      S.model = null;
      S.modelStatus = "missing";
      setPill("pillModel", "AI: Load Failed", "bad");
      const hint = window.location.protocol === "file:"
        ? " Open via http://localhost:8000 (not file://)."
        : "";
      log("[AI] Failed to load ./model/ (" + err.message + ")." + hint, "alert");
      showBanner("Local AI failed to load: " + err.message + hint, "error");
    }
    paint();
  }

  async function detectFrame(video) {
    if (!S.model || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || S.simLock) {
      return null;
    }
    const inputSize = (S.model._metadata && S.model._metadata.imageSize) || 224;
    const frameCanvas = captureVideoFrameCanvas(video, inputSize);
    let preds;
    try {
      preds = await S.model.predict(frameCanvas);
    } catch (err) {
      const switched = await ensureCpuFallback(err.message);
      if (!switched) throw err;
      preds = await S.model.predict(frameCanvas);
    }
    const out = { Monkey: 0, Birds: 0, Rodents: 0, Human: 0, Normal: 0 };
    let matched = false;
    for (const p of preds) {
      const key = mapLabel(p.className);
      if (key) {
        out[key] = Math.max(out[key], Number(p.probability) || 0);
        matched = true;
      }
    }
    return matched ? out : null;
  }

  // ---------------- Camera ----------------
  async function startCamera() {
    if (S.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showBanner("Camera API unavailable in this browser context. Open via http://localhost:8000.", "error");
      return;
    }
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      const v = document.createElement("video");
      v.id = "camVideo";
      v.srcObject = S.stream;
      v.autoplay = true;
      v.muted = true;
      v.playsInline = true;
      if (S.mirrored) v.classList.add("mirrored");
      $("camPlaceholder").style.display = "none";
      $("videoBox").appendChild(v);
      v.play().catch(() => {});
      setPill("pillCam", "Camera: Live", "ok");
      log("[SYS] Camera started", "info");
      paint();
    } catch (e) {
      showBanner("Camera error: " + (e.name === "NotAllowedError"
        ? "Permission denied. Allow camera access in the browser address bar."
        : e.message), "error");
    }
  }

  function stopCamera() {
    if (!S.stream) return;
    S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null;
    const v = $("camVideo");
    if (v) v.remove();
    $("camPlaceholder").style.display = "";
    setPill("pillCam", "Camera: Off", "wait");
    log("[SYS] Camera stopped", "info");
    paint();
  }

  // ---------------- Simulator with Simulation Lock ----------------
  function setSimulation(targetClass, value) {
    S.simLock = true;
    const rest = Math.max(0, 1 - value) / (CLASSES.length - 1);
    for (const c of CLASSES) {
      S.probs[c.key] = c.key === targetClass ? value : rest;
    }
    log(`[AI] Simulator Lock ON: ${targetClass} ${Math.round(value * 100)}%`, "info");
    updateLight();
    stepAutoGuard();
    paint();
  }

  function unlockSimulation() {
    S.simLock = false;
    log("[AI] Simulation Lock OFF — resumed live AI vision", "info");
    paint();
  }

  // ---------------- Day / Night Theme ----------------
  function applyTheme(theme) {
    S.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", S.theme);
    $("metaThemeColor").setAttribute("content", S.theme === "dark" ? "#091624" : "#237a4b");
    $("themeIcon").textContent = S.theme === "dark" ? "☀️" : "🌙";
    $("themeText").textContent = S.theme === "dark" ? "Day Mode" : "Night Mode";
    try { localStorage.setItem("sentinels_theme", S.theme); } catch (_) {}
  }

  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem("sentinels_theme"); } catch (_) {}
    if (saved === "dark" || saved === "light") {
      applyTheme(saved);
    } else {
      const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(dark ? "dark" : "light");
    }
  }

  // ---------------- UI Painting ----------------
  function paint() {
    const L = S.light;
    const conn = S.uno.connState;
    const anyActive = S.act.kind === "seq" || S.act.kind === "test";
    const now = Date.now();

    // Top Uno Pill & Connect Button
    const unoPills = {
      disconnected: { text: "Uno: Virtual",                cls: "wait" },
      connecting:   { text: "Uno: Connecting…",            cls: "wait" },
      connected:    { text: "Uno: Connected",              cls: "ok"   },
      stale:        { text: "Uno: Stale (No data)",        cls: "bad"  }
    };
    const up = unoPills[conn] || unoPills.disconnected;
    setPill("pillUno", up.text, up.cls);

    const btnUno = $("btnUnoToggle");
    btnUno.disabled = (conn === "connecting");
    btnUno.textContent = conn === "connecting"
      ? "⏳ Connecting…"
      : (conn === "disconnected" ? "🔌 Connect Uno" : "🔌 Disconnect");

    // Hero Card
    const hero = $("heroCard");
    hero.className = "card hero-card state-" + L;
    const heroStates = {
      g: {
        orb: "🌿",
        title: S.mode === "auto" ? "Field is Clear · Auto Guard Watching" : "Field is Clear & Safe",
        desc: S.mode === "auto"
          ? "Auto Guard is watching live for monkeys, birds, and rodents."
          : "Start the camera and turn on Auto Guard to protect crops automatically."
      },
      y: {
        orb: "👀",
        title: `${S.top} Spotted — Watching Closely`,
        desc: `Confidence ${Math.round(S.topVal * 100)}%. Confirming before triggering deterrents.`
      },
      r: {
        orb: anyActive ? "🔊" : "🚨",
        title: anyActive ? `Scaring ${S.top} Away!` : `Close Threat: ${S.top} (${Math.round(S.topVal * 100)}%)`,
        desc: anyActive
          ? "Deterrents are running with anti-habituation rotation."
          : "High threat detected! Turn on Auto Guard or tap Quick Scare."
      },
      h: {
        orb: "🧑‍🌾",
        title: "Safety Pause — Person in Field",
        desc: "All deterrents are safely turned OFF while a worker is visible."
      }
    };
    const hs = heroStates[L] || heroStates.g;
    $("heroOrb").textContent = hs.orb;
    $("heroHeadline").textContent = hs.title;
    $("heroDesc").textContent = hs.desc;

    $("btnCamToggle").textContent = S.stream ? "⏹️ Stop Camera" : "📷 Start Camera";
    $("btnCamToggle").className = S.stream ? "btn" : "btn btn-primary";

    $("btnAutoToggle").textContent = S.mode === "auto" ? "🛡️ Auto Guard: ON" : "🛡️ Auto Guard: OFF";
    $("btnAutoToggle").className = S.mode === "auto" ? "btn btn-auto-on" : "btn";

    // Quick steps
    $("stepCam").classList.toggle("done", Boolean(S.stream));
    $("stepModel").classList.toggle("done", S.modelStatus === "ready");
    $("stepUno").classList.toggle("done", conn === "connected");
    $("stepAuto").classList.toggle("done", S.mode === "auto");

    // Camera Box & Traffic Light
    $("videoBox").className = "video-box border-" + L;
    $("camTag").textContent = `${S.top.toUpperCase()} · ${Math.round(S.topVal * 100)}%`;
    $("simLockBadge").classList.toggle("show", S.simLock);
    $("btnUnlockSim").style.display = S.simLock ? "inline-flex" : "none";

    $("lampR").classList.toggle("on", L === "r");
    $("lampY").classList.toggle("on", L === "y" || L === "h");
    $("lampG").classList.toggle("on", L === "g");
    $("tlLabel").textContent = { g: "Safe", y: "Watch", r: "Alert", h: "Human" }[L];

    // 5-Class Bars
    $("probsList").innerHTML = CLASSES.map((c) => {
      const pct = Math.round((S.probs[c.key] || 0) * 100);
      let fillCls = "";
      if (c.type === "human" && pct >= 40) fillCls = "c-human";
      else if (c.type === "safe" && c.key === S.top) fillCls = "c-safe";
      else if (c.type === "pest" && pct >= S.cfg.close * 100) fillCls = "c-pest-r";
      else if (c.type === "pest" && pct >= 45) fillCls = "c-pest-y";
      return `
        <div class="prob-row">
          <span class="prob-name"><span>${c.icon}</span>${c.label}</span>
          <div class="prob-track"><div class="prob-fill ${fillCls}" style="width:${pct}%"></div></div>
          <span class="prob-pct">${pct}%</span>
        </div>`;
    }).join("");

    // Arduino Output Link Card
    const connLabels = {
      disconnected: "Virtual Mode",
      connecting:   "Connecting…",
      connected:    "Connected — Outputs Ready",
      stale:        "Stale"
    };
    $("unoConnVal").textContent = connLabels[conn] || "Virtual Mode";
    $("unoStateVal").textContent = S.uno.unoState || "IDLE";

    const hbEl = $("hbVal");
    if (conn === "disconnected") {
      hbEl.textContent = "Not connected";
      hbEl.className = "uno-stat-val";
    } else if (conn === "connecting") {
      hbEl.textContent = "Waiting for READY…";
      hbEl.className = "uno-stat-val";
    } else if (S.uno.lastLineAt === 0) {
      hbEl.textContent = "No data yet";
      hbEl.className = "uno-stat-val hb-stale";
    } else {
      const ageSec = Math.max(0, Math.round((now - S.uno.lastLineAt) / 1000));
      const tsStr = new Date(S.uno.lastLineAt).toLocaleTimeString([], { hour12: false });
      if (conn === "stale" || ageSec > 6) {
        hbEl.textContent = `Stale (${ageSec}s ago)`;
        hbEl.className = "uno-stat-val hb-stale";
      } else {
        hbEl.textContent = ageSec <= 1 ? `${tsStr} (live)` : `${tsStr} (${ageSec}s ago)`;
        hbEl.className = "uno-stat-val hb-ok";
      }
    }

    // Active relay/servo indicator bar
    const unoRunText = $("unoRunText");
    const unoRunTimer = $("unoRunTimer");
    const unoRunBar = $("unoRunBar");
    if (S.act.kind === "seq") {
      const total = Math.max(1, S.act.endsAt - S.act.startedAt);
      const pct = Math.min(100, Math.max(0, Math.round(((now - S.act.startedAt) / total) * 100)));
      const left = Math.max(0, Math.ceil((S.act.endsAt - now) / 1000));
      const modeTag = S.act.origin === "virtual" ? "[Virtual] " : "";
      unoRunText.textContent = `${modeTag}Relays CH ${S.act.channels.join(",")} ON + Servo active`;
      unoRunTimer.textContent = `${left}s`;
      unoRunBar.style.width = `${pct}%`;
    } else if (S.act.kind === "cooldown") {
      const total = Math.max(1, S.act.endsAt - S.act.startedAt);
      const pct = Math.min(100, Math.max(0, Math.round(((now - S.act.startedAt) / total) * 100)));
      const left = Math.max(0, Math.ceil((S.act.endsAt - now) / 1000));
      unoRunText.textContent = "Cooldown — relays OFF, servo home (90°)";
      unoRunTimer.textContent = `${left}s`;
      unoRunBar.style.width = `${pct}%`;
    } else if (S.act.kind === "test") {
      const total = Math.max(1, S.act.endsAt - S.act.startedAt);
      const pct = Math.min(100, Math.max(0, Math.round(((now - S.act.startedAt) / total) * 100)));
      const left = Math.max(0, Math.ceil((S.act.endsAt - now) / 1000));
      unoRunText.textContent = "Health Test — cycling CH1→CH4 + Servo sweep";
      unoRunTimer.textContent = `${left}s`;
      unoRunBar.style.width = `${pct}%`;
    } else {
      unoRunText.textContent = conn === "connected"
        ? "Outputs idle — ready for camera trigger or manual test"
        : "Virtual mode — connect Arduino Uno for hardware outputs";
      unoRunTimer.textContent = "--";
      unoRunBar.style.width = "0%";
    }

    // Deterrent Output Notice & Duration Selector
    const notice = $("outputNotice");
    const durSel = $("selManualDur");
    const durNote = $("durNote");
    if (conn === "connected") {
      notice.className = "output-notice full-ready";
      const stTxt = S.act.kind === "seq"
        ? `Running CH ${S.act.channels.join(",")} (${Math.max(0, Math.ceil((S.act.endsAt - now) / 1000))}s left)`
        : S.act.kind === "cooldown"
          ? `Cooldown (${Math.max(0, Math.ceil((S.act.cooldownEndsAt - now) / 1000))}s left)`
          : S.act.kind === "test"
            ? "Health Test running (~5.2s)"
            : "Arduino Uno connected — fixed 6 s SEQ + 3 s cooldown";
      notice.textContent = "✅ " + stTxt;
      durSel.disabled = true;
      durNote.textContent = "(Firmware fixed 6 s)";
    } else if (conn === "stale") {
      notice.className = "output-notice stale";
      notice.textContent = "🔴 Uno link stale (> 6 s without data) — outputs locked for safety until heartbeat resumes.";
      durSel.disabled = true;
      durNote.textContent = "(Link stale)";
    } else {
      notice.className = "output-notice";
      notice.textContent = "🖥️ Virtual Mode (no Uno connected) — manual controls run local UI simulation only.";
      durSel.disabled = false;
      durNote.textContent = "(Virtual sim)";
    }

    // Device List
    const outputsDisabled = (conn === "stale");
    $("devList").innerHTML = DEVICES.map((d) => {
      const isActive = d.relay ? S.act.channels.includes(d.id) : S.act.servoActive;
      const checked = S.en[d.id] ? "checked" : "";
      const stateTxt = isActive
        ? (S.act.origin === "virtual" ? "SIM ACTIVE" : "ACTIVE")
        : (outputsDisabled ? "Stale" : (!d.relay ? "Auto" : (S.en[d.id] ? "Ready" : "Off")));
      const btnLabel = isActive ? "Stop" : (d.relay ? "Run" : "Test");
      const checkHtml = d.relay
        ? `<input class="dev-check" type="checkbox" ${checked} data-en-id="${d.id}" title="Include in Auto Guard">`
        : `<span class="pill" style="font-size:0.70rem;padding:2px 6px;">Auto</span>`;
      return `
        <div class="dev-row ${isActive ? "active" : ""}">
          <div class="dev-left">
            ${checkHtml}
            <span class="dev-icon" aria-hidden="true">${d.icon}</span>
            <div class="dev-info">
              <div class="dev-name">${d.name}</div>
              <div class="dev-meta">${d.pin} · ${d.desc}</div>
            </div>
          </div>
          <div class="dev-right">
            <span class="dev-state">${stateTxt}</span>
            <button class="btn btn-sm ${isActive ? "btn-danger" : ""}" type="button" data-dev-btn="${d.id}">
              ${btnLabel}
            </button>
          </div>
        </div>`;
    }).join("");

    // Auto Guard & Hardware Progress Card
    const A = S.A;
    $("pillMode").textContent = S.mode === "auto" ? "Auto Guard ON" : "Manual Mode";
    $("pillMode").className = "pill " + (S.mode === "auto" ? "ok" : "");
    $("escLevelPill").textContent = `Level ${A.level}`;
    $("escLevelPill").className = "pill " + (A.level >= 2 ? "bad" : A.level === 1 ? "wait" : "");

    let phaseTitle = "Manual Mode (Standby)";
    let detail = "Tap 'Auto Guard' above to automatically confirm pests and rotate deterrents.";
    let progPct = 0;

    if (S.act.kind === "seq" || S.act.kind === "test" || S.act.kind === "cooldown") {
      const total = Math.max(1, S.act.endsAt - S.act.startedAt);
      progPct = Math.min(100, Math.max(0, Math.round(((now - S.act.startedAt) / total) * 100)));
      const left = Math.max(0, Math.ceil((S.act.endsAt - now) / 1000));
      if (S.act.kind === "seq") {
        const originLbl = S.act.origin === "virtual" ? "Virtual Sim" : "Hardware SEQ";
        phaseTitle = `${originLbl} Active (CH ${S.act.channels.join(",")})`;
        detail = `Relays ON + Servo animating · ${left}s remaining`;
      } else if (S.act.kind === "test") {
        phaseTitle = S.act.origin === "virtual" ? "Virtual Health Test" : "Hardware Health Test";
        detail = `Cycling CH1→CH4 + Servo · ${left}s remaining`;
      } else {
        phaseTitle = "Hardware Cooldown";
        detail = `Relays OFF, servo home · Ready in ${left}s`;
      }
    } else if (S.mode === "auto") {
      const names = {
        watch: "Watching Field",
        run:   `Scaring Pests (Level ${A.level})`,
        pause: "Pausing Before Check",
        check: "Checking If Pest Left",
        clear: "All Clear Cooldown",
        hold:  "Human Safety Hold"
      };
      phaseTitle = names[A.phase] || A.phase;
      const left = Math.max(0, Math.ceil((A.end - now) / 1000));
      if (A.phase === "watch") {
        detail = A.streak > 0
          ? `Confirming pest (${A.streak}/${S.cfg.frames} frames)…`
          : "Standing guard. Will start Level 1 when a pest is confirmed.";
      } else if (A.phase === "hold") {
        detail = `Person detected — resuming guard in ${left}s once clear.`;
        progPct = Math.min(100, Math.max(0, Math.round(((now - A.phaseStart) / Math.max(1, A.end - A.phaseStart)) * 100)));
      } else {
        detail = `${phaseTitle} · ${left}s remaining`;
        progPct = Math.min(100, Math.max(0, Math.round(((now - A.phaseStart) / Math.max(1, A.end - A.phaseStart)) * 100)));
      }
    }

    $("escPhase").textContent = phaseTitle;
    $("escDetail").textContent = detail;
    $("escBar").style.width = progPct + "%";

    const fwEl = $("diagFirmware");
    if (fwEl) fwEl.value = `${conn} (${S.uno.unoState})`;
  }

  // ---------------- Settings Grid ----------------
  function buildSettings() {
    const grid = $("settingsGrid");
    const fields = SETTINGS_SPEC.map((f) => `
      <div class="field-group">
        <label for="cfg_${f.key}">${f.label}</label>
        <input id="cfg_${f.key}" type="number" step="${f.step}" min="${f.min}" max="${f.max}" value="${S.cfg[f.key]}" data-cfg="${f.key}">
      </div>`).join("");

    const serialInfo = `
      <div class="field-group">
        <label for="diagBaud">Serial Link (Authoritative)</label>
        <input id="diagBaud" type="text" value="115200 baud, 8N1 (ASCII \\n)" disabled>
      </div>
      <div class="field-group">
        <label for="diagFirmware">Uno Output Link</label>
        <input id="diagFirmware" type="text" value="disconnected (IDLE)" disabled>
      </div>`;

    grid.innerHTML = fields + serialInfo;
    grid.addEventListener("change", (e) => {
      const k = e.target.dataset.cfg;
      if (!k) return;
      const val = parseFloat(e.target.value);
      if (!isNaN(val)) {
        S.cfg[k] = val;
        log(`[SYS] Setting updated: ${k} = ${val}`, "info");
      }
    });
  }

  // ---------------- Event Wiring ----------------
  function setMode(newMode) {
    if (S.mode === "auto" && newMode === "manual") {
      if (unoLink.port && !unoLink.closing && S.act.kind === "seq" && S.act.origin === "host") {
        unoLink.send("STOP", { urgent: true });
      }
      if (S.act.origin === "virtual") clearActuatorState();
    }
    S.mode = newMode;
    Object.assign(S.A, { phase: "watch", level: 0, streak: 0, devs: [] });
    log("[SYS] Mode switched to: " + newMode.toUpperCase(), "info");
    paint();
  }

  function bindEvents() {
    $("btnTheme").addEventListener("click", () => applyTheme(S.theme === "dark" ? "light" : "dark"));
    $("btnDismissBanner").addEventListener("click", () => hideBanner());
    $("btnCamToggle").addEventListener("click", () => (S.stream ? stopCamera() : startCamera()));
    $("btnAutoToggle").addEventListener("click", () => setMode(S.mode === "auto" ? "manual" : "auto"));
    $("btnUnoToggle").addEventListener("click", () => {
      if (unoLink.port || S.uno.connState !== "disconnected") unoLink.disconnect("user");
      else unoLink.connect();
    });
    $("btnStop").addEventListener("click", emergencyStop);
    $("btnReloadModel").addEventListener("click", loadModel);
    $("btnUnlockSim").addEventListener("click", unlockSimulation);

    $("btnMirror").addEventListener("click", () => {
      S.mirrored = !S.mirrored;
      const v = $("camVideo");
      if (v) v.classList.toggle("mirrored", S.mirrored);
    });

    $("btnPingUno").addEventListener("click", () => {
      if (!unoLink.port || S.uno.connState === "disconnected") {
        showBanner("Uno is not connected — click Connect Uno first (Virtual mode is active).", "info");
        log("[HW] Ping skipped — no Uno connected", "serial");
        return;
      }
      S.uno.lastPingSentAt = Date.now();
      unoLink.send("PING");
    });

    $("btnQuickScare").addEventListener("click", () => {
      const checked = getCheckedRelayChannels();
      fireManualChannels(checked, "Quick Scare");
    });

    $("btnRand2").addEventListener("click", () => {
      const en = getCheckedRelayChannels();
      const chosen = en.slice().sort(() => Math.random() - 0.5).slice(0, Math.min(2, en.length));
      fireManualChannels(chosen, "2 Random");
    });

    $("btnHealthTest").addEventListener("click", runHealthTest);

    document.querySelectorAll("[data-sim]").forEach((btn) => {
      btn.addEventListener("click", () => setSimulation(btn.dataset.sim, parseFloat(btn.dataset.val)));
    });

    $("devList").addEventListener("change", (e) => {
      const id = Number(e.target.dataset.enId);
      if (id) {
        S.en[id] = e.target.checked;
        paint();
      }
    });

    $("devList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dev-btn]");
      if (!btn) return;
      const id = Number(btn.dataset.devBtn);
      const dev = DEVICES.find((d) => d.id === id);
      if (!dev) return;

      const isActive = dev.relay ? S.act.channels.includes(id) : S.act.servoActive;
      if (isActive) {
        emergencyStop();
        return;
      }
      if (!dev.relay) {
        runHealthTest();
        return;
      }
      fireManualChannels([id], dev.name);
    });

    document.querySelectorAll("[data-log-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        S.logFilter = btn.dataset.logFilter;
        document.querySelectorAll("[data-log-filter]").forEach((b) => b.classList.toggle("btn-primary", b === btn));
        renderLog();
      });
    });

    $("btnExportLog").addEventListener("click", () => {
      const text = LOG.slice().reverse().map((e) => `[${e.ts}] (${e.cat}) ${e.msg}`).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      a.download = `sentinels-field-log-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
    });

    $("btnClearLog").addEventListener("click", () => {
      LOG = [];
      try { localStorage.removeItem("sentinels_log_v3"); } catch (_) {}
      renderLog();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") emergencyStop();
    });

    window.addEventListener("pagehide", () => {
      if (unoLink.port) unoLink.disconnect("pagehide");
    });
  }

  // ---------------- Main 350ms Vision & UI Loop ----------------
  async function mainLoop() {
    try {
      const v = $("camVideo");
      if (v && !S.simLock && S.model) {
        const res = await detectFrame(v);
        if (res) Object.assign(S.probs, res);
      }
    } catch (e) {
      console.error("Vision loop error:", e);
      const now = Date.now();
      if (now - lastVisionErrAt > 5000) {
        lastVisionErrAt = now;
        log("[AI] Vision loop error: " + (e && e.message ? e.message : String(e)), "alert");
      }
    }
    updateLight();
    stepAutoGuard();
    paint();
    setTimeout(mainLoop, 350);
  }

  function registerSW() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
        console.warn("Service worker skipped:", err.message);
      });
    }
  }

  window.__SENTINELS__ = {
    S,
    unoLink,
    parseUnoLine,
    formatSeqCommand,
    handleUnoLine,
    fireManualChannels,
    runHealthTest,
    emergencyStop,
    setSimulation,
    unlockSimulation,
    setMode,
    getLog: () => LOG.slice()
  };

  // ---------------- Boot ----------------
  initTheme();
  buildSettings();
  bindEvents();
  renderLog();
  paint();
  log("[SYS] Sentinels of the Field ready (Camera-Only AI · Output Controller)", "info");
  loadModel();
  registerSW();
  mainLoop();
})();
