/* ============================================================
   Sentinels of the Field — Offline-First PWA & Arduino Uno Link
   Authoritative Protocol: docs/PROTOCOL.md (115200 baud, 8N1)
   - Supports Input-Only firmware (READY,SENSORS,UNO) and
     Full firmware (READY,SENTINELS,UNO) with automatic detection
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
  const STALE_TIMEOUT_MS = 5000;
  const SENSORS_FALLBACK_MS = 1500;
  const STATUS_POLL_INTERVAL_MS = 1000;
  const WRITE_TIMEOUT_MS = 1500;
  const HW_SEQ_MS = 6000;        // Fixed in Sentinels.ino (SEQ_MS = 6000)
  const HW_SEQ_WATCHDOG_MS = 7200;
  const HW_COOLDOWN_MS = 3000;   // Fixed in Sentinels.ino (COOLDOWN_MS = 3000)
  const HW_CYCLE_MIN_MS = 9000;  // 6 s run + 3 s cooldown
  const HW_TEST_MS = 5200;       // 4 * 800 ms + 2000 ms servo sweep
  const HW_TEST_WATCHDOG_MS = 7200;
  const DIST_TRIGGER_CM = 200;

  // Canonical 5-class order (auto-normalizes Teachable Machine label variants)
  const CLASSES = [
    { key: "Monkey",  label: "Monkey",  icon: "🐒", type: "pest"  },
    { key: "Birds",   label: "Birds",   icon: "🐦", type: "pest"  },
    { key: "Rodents", label: "Rodents", icon: "🐀", type: "pest"  },
    { key: "Human",   label: "Human",   icon: "🧑‍🌾", type: "human" },
    { key: "Normal",  label: "Normal",  icon: "🌿", type: "safe"  }
  ];

  // Authoritative pin & channel map from Circuit & Firmware Spec
  const DEVICES = [
    { id: 1, name: "Alarm Buzzer",        pin: "CH1 · D8",   icon: "🔔", desc: "Acoustic alarm buzzer (Active LOW)",    relay: true  },
    { id: 2, name: "Water Sprayer Pump",  pin: "CH2 · D9",   icon: "💧", desc: "5V pump + 1N4007 flyback diode",       relay: true  },
    { id: 3, name: "LED Strobe Light",    pin: "CH3 · D10",  icon: "💡", desc: "Visual strobe (220–330 Ω if bare)",     relay: true  },
    { id: 4, name: "Ultrasonic Repeller", pin: "CH4 · D11",  icon: "📡", desc: "25–40 kHz repeller (future CH4)",       relay: true  },
    { id: 5, name: "Flag & Nozzle Servo", pin: "Servo · A3", icon: "🚩", desc: "Auto-waves during SEQ & TEST (90° home)", relay: false }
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

  const FULL_STATES = new Set(["IDLE", "RUNNING", "COOLDOWN", "TESTING"]);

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

  function parseKeyValues(tokens) {
    const out = {};
    for (const tok of tokens) {
      const idx = tok.indexOf("=");
      if (idx > 0) {
        const k = tok.slice(0, idx).trim().toUpperCase();
        const v = tok.slice(idx + 1).trim();
        out[k] = v;
      }
    }
    return out;
  }

  /**
   * Authoritative line parser per docs/PROTOCOL.md.
   * Handles comma-containing SEQ=1,3,4 inside full STATUS lines safely.
   */
  function parseUnoLine(rawLine) {
    const line = String(rawLine || "").replace(/\r/g, "").trim();
    if (!line) return null;

    const upper = line.toUpperCase();

    if (upper === "READY,SENSORS,UNO") return { type: "READY", firmware: "input", raw: line };
    if (upper === "READY,SENTINELS,UNO") return { type: "READY", firmware: "full", raw: line };
    if (upper.startsWith("READY,")) return { type: "READY", firmware: "unknown", raw: line };

    if (upper === "PONG") return { type: "PONG", raw: line };
    if (upper === "IR,DETECTED") return { type: "IR_DETECTED", raw: line };
    if (upper === "DONE,SEQ") return { type: "DONE_SEQ", raw: line };
    if (upper === "ACK,STOP") return { type: "ACK_STOP", raw: line };
    if (upper === "ACK,TEST") return { type: "ACK_TEST", raw: line };
    if (upper === "TEST,START") return { type: "TEST_START", raw: line };
    if (upper === "TEST,DONE") return { type: "TEST_DONE", raw: line };
    if (upper === "ACK,STREAM,ON") return { type: "ACK_STREAM", on: true, raw: line };
    if (upper === "ACK,STREAM,OFF") return { type: "ACK_STREAM", on: false, raw: line };

    if (upper.startsWith("ACK,SEQ,")) {
      const rest = line.slice(8).trim();
      return { type: "ACK_SEQ", channels: parseChannels(rest), rawChannels: rest, raw: line };
    }
    if (upper.startsWith("SCARE,FIRED,")) {
      const rest = line.slice(12).trim();
      return { type: "SCARE_FIRED", channels: parseChannels(rest), rawChannels: rest, raw: line };
    }
    if (upper.startsWith("ERR,")) {
      const parts = line.split(",");
      const code = (parts[1] || "").trim().toUpperCase();
      const detail = parts.slice(2).join(",").trim();
      return { type: "ERR", code, detail, raw: line };
    }

    if (upper.startsWith("SENSORS,")) {
      const fields = parseKeyValues(line.slice(8).split(","));
      return { type: "SENSORS", fields, raw: line };
    }

    if (upper.startsWith("MOTION,")) {
      const fields = parseKeyValues(line.slice(7).split(","));
      return { type: "MOTION", fields, raw: line };
    }

    if (upper.startsWith("STATUS,")) {
      let body = line.slice(7);
      // Extract trailing SEQ=... (which may itself contain commas like SEQ=1,3,4)
      let lastSeqRaw = null;
      const seqIdx = body.toUpperCase().indexOf(",SEQ=");
      if (seqIdx >= 0) {
        lastSeqRaw = body.slice(seqIdx + 5).trim();
        body = body.slice(0, seqIdx);
      } else if (body.toUpperCase().startsWith("SEQ=")) {
        lastSeqRaw = body.slice(4).trim();
        body = "";
      }

      const tokens = body ? body.split(",") : [];
      let unoState = null;
      let startIdx = 0;
      if (tokens.length > 0 && !tokens[0].includes("=")) {
        const maybeState = tokens[0].trim().toUpperCase();
        if (FULL_STATES.has(maybeState)) {
          unoState = maybeState;
          startIdx = 1;
        }
      }
      const fields = parseKeyValues(tokens.slice(startIdx));
      const inferredFirmware = unoState ? "full" : (fields.IR !== undefined ? "input" : "unknown");
      return {
        type: "STATUS",
        unoState,
        inferredFirmware,
        fields,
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

    // Unified Uno connection & firmware state
    uno: {
      connState: "disconnected", // disconnected | connecting | connected-input | connected-full | stale
      firmware: "none",          // none | unknown | input | full
      unoState: "IDLE",          // IDLE | RUNNING | COOLDOWN | TESTING
      handshakeOk: false,
      lastLineAt: 0,
      lastSensorsAt: 0,
      lastPingSentAt: 0,
      lastPingRttMs: null,
      lastSeqMask: []
    },

    // Live sensor telemetry
    sensors: {
      pirL: 0,
      pirR: 0,
      distL: -1,
      distR: -1,
      ir: 0,
      irFlashUntil: 0,
      motionFlashUntil: 0
    },

    // Active actuator state (physical on full firmware, or clearly-labeled virtual simulation)
    act: {
      kind: "idle",        // idle | seq | test | cooldown
      origin: "none",      // none | host | uno-ir | uno-btn | virtual | dry-run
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

    en: { 1: true, 2: true, 3: true, 4: true, 5: true },

    cfg: {
      thr: 0.85,
      close: 0.90,
      humanThr: 0.50,
      frames: 3,
      dwell: 6,
      pause: 3,
      check: 6,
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

    motionBusy: false,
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
        // Handle localStorage quota gracefully by trimming older entries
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
      this.lastStatusPollAt = 0;
      this.streamOnAcked = false;
      this.suppressNextStreamUnknown = false;
    }

    isSupported() {
      return typeof navigator !== "undefined" && "serial" in navigator;
    }

    isConnected() {
      return this.port !== null && !this.closing &&
        (S.uno.connState === "connected-input" || S.uno.connState === "connected-full" || S.uno.connState === "stale");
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
      S.uno.firmware = "unknown";
      S.uno.handshakeOk = false;
      S.uno.lastLineAt = 0;
      S.uno.lastSensorsAt = 0;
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

        // Listen for physical USB cable unplug
        if (navigator.serial && typeof navigator.serial.addEventListener === "function") {
          navigator.serial.addEventListener("disconnect", (ev) => {
            if (ev.target === this.port) {
              log("[HW] USB cable disconnected", "serial");
              showBanner("Arduino Uno disconnected (USB unplugged). Plug back in and click Connect Uno.", "warn");
              this.disconnect("unplug");
            }
          }, { signal: this.abortCtrl.signal });
        }

        // Start newline-buffered reader BEFORE/WHILE waiting for READY
        this.readLoopPromise = this._readLoop(port);
        log(`[HW] Serial port opened (${SERIAL_BAUD} baud, 8N1) — waiting for READY…`, "serial");

        // Handshake fallback if READY is missed after 3 s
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

        // 1 s health check & full-firmware STATUS? fallback ticker
        this.healthTimer = setInterval(() => this._healthTick(), 1000);

        this.transitioning = false;
        this.onStateChange();
        return true;
      } catch (e) {
        this.transitioning = false;
        S.uno.connState = "disconnected";
        S.uno.firmware = "none";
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
          // Read loop ended naturally (port unplugged / closed externally)
          this.disconnect("stream-ended");
        }
      }
    }

    _healthTick() {
      if (!this.port || this.closing) return;
      const now = Date.now();

      // Detect stale link after 5 s of silence once connected
      if (S.uno.lastLineAt > 0 && (now - S.uno.lastLineAt) > STALE_TIMEOUT_MS) {
        if (S.uno.connState !== "stale") {
          S.uno.connState = "stale";
          log("[ALERT] [HW] Uno heartbeat stale (> 5 s without serial data)", "alert");
          this.onStateChange();
        }
      }

      // Full firmware currently has no 1 s SENSORS stream: poll STATUS? at 1 Hz
      // when > 1.5 s since last SENSORS line. Stops automatically once merged.
      if (
        S.uno.firmware === "full" &&
        (now - S.uno.lastSensorsAt) > SENSORS_FALLBACK_MS &&
        (now - this.lastStatusPollAt) >= STATUS_POLL_INTERVAL_MS &&
        this.writePendingCount === 0
      ) {
        this.lastStatusPollAt = now;
        this.send("STATUS?", { quiet: true });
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

      // Cap pending non-urgent writes so the queue can never flood
      if (!urgent && this.writePendingCount >= 6) {
        if (!quiet) log(`[HW] Dropped TX (${clean}) — write queue busy`, "serial");
        return false;
      }

      const bytes = enc.encode(clean + "\n");

      // Urgent STOP bypasses any stalled queue so Emergency Stop never hangs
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

      // Best-effort STOP on clean user disconnect ONLY for full firmware
      if (reason === "user" && S.uno.firmware === "full" && this.writer) {
        try {
          await this._writeWithTimeout(this.writer, enc.encode("STOP\n"));
        } catch (_) {}
      }

      // Cancel reader first so port.close() will succeed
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
      this.suppressNextStreamUnknown = false;

      clearActuatorState();
      if (S.mode === "auto") {
        S.mode = "manual";
        Object.assign(S.A, { phase: "watch", level: 0, streak: 0, devs: [] });
      }

      S.uno.connState = "disconnected";
      S.uno.firmware = "none";
      S.uno.unoState = "IDLE";
      S.uno.handshakeOk = false;
      S.uno.lastLineAt = 0;
      S.uno.lastSensorsAt = 0;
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

    // Watchdog in case DONE,SEQ is lost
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
  function applySensorFields(fields) {
    if (!fields) return;
    if (fields.PIR_L !== undefined) S.sensors.pirL = Number(fields.PIR_L) ? 1 : 0;
    if (fields.PIR_R !== undefined) S.sensors.pirR = Number(fields.PIR_R) ? 1 : 0;
    if (fields.DIST_L !== undefined) {
      const v = Number(fields.DIST_L);
      S.sensors.distL = isNaN(v) ? -1 : v;
    }
    if (fields.DIST_R !== undefined) {
      const v = Number(fields.DIST_R);
      S.sensors.distR = isNaN(v) ? -1 : v;
    }
    if (fields.IR !== undefined) S.sensors.ir = Number(fields.IR) ? 1 : 0;
  }

  function markUnoAlive(inferredFw = null) {
    const now = Date.now();
    S.uno.lastLineAt = now;
    if (inferredFw === "input" || inferredFw === "full") {
      S.uno.firmware = inferredFw;
    }
    if (unoLink.port || S.uno.connState !== "disconnected") {
      if (S.uno.firmware === "full") S.uno.connState = "connected-full";
      else if (S.uno.firmware === "input") S.uno.connState = "connected-input";
    }
  }

  function handleUnoLine(rawLine) {
    const msg = parseUnoLine(rawLine);
    if (!msg) return;

    if (msg.type === "READY") {
      clearActuatorState();
      S.uno.handshakeOk = false;
      S.uno.unoState = "IDLE";
      markUnoAlive(msg.firmware);
      log(`[HW] RX ${msg.raw} — detected ${msg.firmware.toUpperCase()} firmware`, "serial");

      // Handshake per docs/PROTOCOL.md §4.2
      S.uno.lastPingSentAt = Date.now();
      unoLink.send("PING");
      unoLink.send("STATUS?");
      // Input-only uses STREAM:ON; old full firmware returns ERR,UNKNOWN,STREAM:ON (silently ignored)
      unoLink.suppressNextStreamUnknown = (msg.firmware === "full");
      unoLink.send("STREAM:ON");
      paint();
      return;
    }

    markUnoAlive();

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

    if (msg.type === "ACK_STREAM") {
      log(`[HW] RX ${msg.raw}`, "serial");
      paint();
      return;
    }

    if (msg.type === "SENSORS") {
      S.uno.lastSensorsAt = Date.now();
      if (S.uno.firmware === "unknown") markUnoAlive("input");
      applySensorFields(msg.fields);
      paint();
      return;
    }

    if (msg.type === "STATUS") {
      if (msg.inferredFirmware !== "unknown" && S.uno.firmware === "unknown") {
        markUnoAlive(msg.inferredFirmware);
        log(`[HW] Inferred ${msg.inferredFirmware.toUpperCase()} firmware from STATUS`, "serial");
      }
      if (msg.unoState) {
        S.uno.unoState = msg.unoState;
        if (msg.unoState === "IDLE" && (S.act.kind === "seq" || S.act.kind === "test")) {
          // Hardware returned to IDLE cleanly
          clearActuatorState();
        }
      }
      if (msg.lastSeq !== null) S.uno.lastSeqMask = msg.lastSeq;
      applySensorFields(msg.fields);
      paint();
      return;
    }

    if (msg.type === "MOTION") {
      applySensorFields(msg.fields);
      S.sensors.motionFlashUntil = Date.now() + 2500;
      handleMotionEvent(msg);
      paint();
      return;
    }

    if (msg.type === "IR_DETECTED") {
      S.sensors.ir = 1;
      S.sensors.irFlashUntil = Date.now() + 2200;
      log("[ALERT] [HW] RX IR,DETECTED (touchless trigger — input-only has no outputs)", "alert");
      setTimeout(() => {
        if (Date.now() >= S.sensors.irFlashUntil) {
          S.sensors.ir = 0;
          paint();
        }
      }, 2300);
      paint();
      return;
    }

    if (msg.type === "SCARE_FIRED") {
      // Full firmware fired a local IR sequence before host could veto
      S.sensors.ir = 1;
      S.sensors.irFlashUntil = Date.now() + 2500;
      const chs = msg.channels.length ? msg.channels : [1, 2, 3, 4];
      beginTrackedSequence(chs, "uno-ir", HW_SEQ_MS);
      log(`[ALERT] [HW] RX ${msg.raw} — Uno fired local IR pulse on CH ${chs.join(",")} (first pulse happens locally; press STOP to halt)`, "alert");
      // If a human is currently visible, immediately send STOP to halt the remainder of the pulse
      if (isHumanBlocking() && S.uno.firmware === "full") {
        log("[ALERT] Human in view during local IR SCARE — sending urgent STOP", "alert");
        unoLink.send("STOP", { urgent: true });
      }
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
      // Advance Auto Guard to pause/check if it was waiting on this hardware run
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

    if (msg.type === "ACK_TEST" || msg.type === "TEST_START") {
      beginTrackedTest(msg.type === "TEST_START" ? "uno-btn" : "host");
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
      // Silently ignore expected ERR,UNKNOWN,STREAM:ON on older full firmware
      if (msg.code === "UNKNOWN" && msg.detail.toUpperCase() === "STREAM:ON" && unoLink.suppressNextStreamUnknown) {
        unoLink.suppressNextStreamUnknown = false;
        return;
      }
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

  // ---------------- Motion -> AI -> Deterrence Pipeline ----------------
  async function handleMotionEvent(msg, isSimulatedMotion = false) {
    const tag = isSimulatedMotion ? "[VIRTUAL MOTION]" : "[HW] RX";
    log(`[ALERT] ${tag} ${msg.raw}`, "alert");

    if (S.motionBusy) {
      log("[AI] Motion check skipped (previous classification still running)", "info");
      return;
    }
    if (S.simLock) {
      log("[AI] AI check skipped (Simulation Lock active)", "info");
      return;
    }
    const video = $("camVideo");
    if (!S.stream || !video) {
      log("[AI] AI check skipped (camera is off)", "info");
      return;
    }
    if (!S.model) {
      log("[AI] AI check skipped (AI model not ready)", "info");
      return;
    }

    S.motionBusy = true;
    try {
      const res = await detectFrame(video);
      if (res) Object.assign(S.probs, res);
      updateLight();
      const pct = Math.round(S.topVal * 100);
      log(`[AI] Motion frame classified -> ${S.top} (${pct}%)`, "info");

      // 1. Human safety always takes priority
      if (isHumanBlocking()) {
        enforceHumanSafety();
        paint();
        return;
      }

      // 2. Auto Guard decision on pest detection
      const isPest = (S.top === "Monkey" || S.top === "Birds" || S.top === "Rodents") && S.topVal >= S.cfg.thr;
      if (!isPest) {
        log(`[AI] No pest above threshold (${Math.round(S.cfg.thr * 100)}%) — holding`, "info");
        paint();
        return;
      }

      if (S.mode !== "auto") {
        log(`[AI] Pest ${S.top} (${pct}%) spotted, but Auto Guard is OFF — manual action required`, "alert");
        paint();
        return;
      }

      // Trigger Auto Guard escalation / deterrence respecting firmware & rate limits
      triggerAutoDeterrenceFromPipeline(S.top, pct);
    } catch (e) {
      log("[AI] Motion classification error: " + e.message, "alert");
    } finally {
      S.motionBusy = false;
      paint();
    }
  }

  function pickRotatedChannels(level) {
    const en = DEVICES.filter((d) => d.relay && S.en[d.id]);
    if (!en.length) return [];
    const count = Math.min(Math.max(1, level), S.cfg.maxDev, en.length);
    let pool = en.filter((d) => !S.A.last.includes(d.id));
    if (pool.length < count) pool = en;
    const chosen = pool.slice().sort(() => Math.random() - 0.5).slice(0, count).map((d) => d.id).sort((a, b) => a - b);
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

  function triggerAutoDeterrenceFromPipeline(pestName, pct) {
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

    if (conn === "connected-input") {
      log(`[AI] Dry-run: AI confirmed ${pestName} (${pct}%) — outputs offline (input-only firmware); no SEQ sent`, "alert");
      S.A.devs = channels;
      return;
    }

    if (conn === "stale") {
      log("[ALERT] Uno link is stale (> 5 s no data) — suppressed firing SEQ for safety", "alert");
      return;
    }

    if (conn === "connected-full") {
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

  // ---------------- Manual Deterrent Controls (Strictly Protocol-Gated) ----------------
  function explainInputOnlyBlocked(actionLabel) {
    const msg = `Outputs unavailable — input-only firmware (relays, servo, buzzer disconnected). ${actionLabel} was not sent to the Uno.`;
    showBanner(msg, "warn");
    log("[HW] Blocked " + actionLabel + " — input-only firmware has no physical outputs", "serial");
  }

  function explainStaleBlocked(actionLabel) {
    const msg = `Uno connection is stale (> 5 s without data). ${actionLabel} blocked for safety — check USB cable or reconnect.`;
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
      return;
    }

    const conn = S.uno.connState;
    if (conn === "connecting") {
      showBanner("Uno is still connecting — wait for handshake before firing.", "warn");
      return;
    }
    if (conn === "connected-input") {
      explainInputOnlyBlocked(label);
      return;
    }
    if (conn === "stale") {
      explainStaleBlocked(label);
      return;
    }

    if (conn === "connected-full") {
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
    log(`[SYS] [virtual simulation] ${label}: CH ${clean.join(",")} for ${sec}s (no hardware connected)`, "info");
    paint();
  }

  function runHealthTest() {
    if (isHumanBlocking()) {
      showBanner("Health Test blocked while a person is in view.", "safety");
      return;
    }
    const conn = S.uno.connState;
    if (conn === "connected-input") {
      explainInputOnlyBlocked("TEST");
      return;
    }
    if (conn === "stale") {
      explainStaleBlocked("TEST");
      return;
    }
    if (conn === "connecting") {
      showBanner("Wait for Uno connection to finish before running Health Test.", "warn");
      return;
    }

    if (conn === "connected-full") {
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
    log("[SYS] [virtual simulation] Health Test started (no hardware connected)", "info");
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
      log("[SYS] [virtual simulation] Health Test complete", "info");
      paint();
    }, HW_TEST_MS));
    paint();
  }

  function emergencyStop() {
    clearActuatorState();
    if (S.mode === "auto") S.mode = "manual";
    Object.assign(S.A, { phase: "watch", level: 0, streak: 0, devs: [] });

    // Safety Rule 1 & 4: Send urgent STOP ONLY on full firmware; NEVER send STOP to input-only
    if (S.uno.firmware === "full" && unoLink.port && !unoLink.closing) {
      unoLink.send("STOP", { urgent: true });
      log("[ALERT] 🛑 EMERGENCY STOP — urgent STOP sent to Uno; timers cleared", "alert");
    } else if (S.uno.firmware === "input") {
      log("[ALERT] 🛑 EMERGENCY STOP — local timers & simulation cleared (input-only firmware has no outputs; STOP not sent)", "alert");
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

    // Stop active host/IR hardware sequence on full firmware immediately
    if (S.uno.firmware === "full" && (S.act.kind === "seq" || S.act.kind === "test")) {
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
        triggerAutoDeterrenceFromPipeline(S.top, Math.round(pestMax * 100));
        // On input-only dry-run, advance to pause/check so UI shows clean cycle
        if (S.uno.connState === "connected-input") {
          A.phase = "pause";
          A.phaseStart = now;
          A.end = now + c.pause * 1000;
        }
      }
    } else if (A.phase === "run") {
      if (now >= A.end && S.act.kind !== "seq") {
        A.phase = "pause";
        A.phaseStart = now;
        A.end = now + Math.max(c.pause, S.uno.connState === "connected-full" ? 3 : c.pause) * 1000;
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
          triggerAutoDeterrenceFromPipeline(S.top, Math.round(pestMax * 100));
          if (S.uno.connState === "connected-input") {
            A.phase = "pause";
            A.phaseStart = now;
            A.end = now + c.pause * 1000;
          }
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
        triggerAutoDeterrenceFromPipeline(S.top, Math.round(pestMax * 100));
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

  async function loadModel() {
    S.modelStatus = "loading";
    setPill("pillModel", "AI: Loading…", "wait");

    if (typeof window.tmImage === "undefined") {
      S.modelStatus = "missing";
      setPill("pillModel", "AI: Missing lib/", "wait");
      log("[AI] Local ./lib/teachablemachine-image.min.js not found — Simulator still works", "alert");
      paint();
      return;
    }

    try {
      const model = await window.tmImage.load("./model/model.json", "./model/metadata.json");
      S.model = model;
      S.modelLabels = typeof model.getClassLabels === "function" ? model.getClassLabels() : [];
      S.modelStatus = "ready";
      setPill("pillModel", `AI: Ready (${S.modelLabels.length || 5}-class)`, "ok");
      log("[AI] Loaded local Teachable Machine model: " + (S.modelLabels.join(", ") || "5 classes"), "info");
    } catch (err) {
      S.model = null;
      S.modelStatus = "missing";
      setPill("pillModel", "AI: Add model/", "wait");
      log("[AI] Model not found in ./model/ (" + err.message + "). Simulator still works.", "info");
    }
    paint();
  }

  async function detectFrame(video) {
    if (!S.model || !video || video.readyState < 2 || S.simLock) return null;
    const preds = await S.model.predict(video);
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

    // Top Uno Pill & Connect Button
    const unoPills = {
      disconnected:      { text: "Uno: Virtual",        cls: "wait" },
      connecting:        { text: "Uno: Connecting…",    cls: "wait" },
      "connected-input": { text: "Uno: Input-Only",     cls: "ok"   },
      "connected-full":  { text: "Uno: Full Ready",     cls: "ok"   },
      stale:             { text: "Uno: Stale (No data)",cls: "bad"  }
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
        desc: conn === "connected-input"
          ? "Uno live sensors connected (input-only firmware — AI dry-run & logging active)."
          : S.mode === "auto"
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
        desc: conn === "connected-input"
          ? "Input-only firmware connected — physical outputs offline (logging & dry-run only)."
          : anyActive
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
    $("stepUno").classList.toggle("done", conn === "connected-input" || conn === "connected-full");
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

    // Live Field Sensor Tiles
    const sn = S.sensors;
    const now = Date.now();
    $("tilePirL").className = "sensor-tile" + (sn.pirL ? " triggered" : "");
    $("pirLState").textContent = sn.pirL ? "MOTION" : "CLEAR";
    $("pirLVal").textContent = sn.pirL ? "Motion detected" : "No motion";

    $("tilePirR").className = "sensor-tile" + (sn.pirR ? " triggered" : "");
    $("pirRState").textContent = sn.pirR ? "MOTION" : "CLEAR";
    $("pirRVal").textContent = sn.pirR ? "Motion detected" : "No motion";

    function paintDist(cm, tileId, valId, barId) {
      if (cm === null || cm === undefined || isNaN(cm) || cm < 0) {
        $(tileId).className = "sensor-tile";
        $(valId).textContent = "--";
        $(barId).style.width = "0%";
        $(barId).className = "dist-fill";
        return;
      }
      // Exact scale per spec: clamp(cm / 200 * 100, 0, 100)%, highlight when 0 < cm < 200
      const pct = Math.max(0, Math.min(100, Math.round((cm / DIST_TRIGGER_CM) * 100)));
      const inRange = cm > 0 && cm < DIST_TRIGGER_CM;
      const veryClose = cm > 0 && cm < 75;
      $(tileId).className = "sensor-tile" + (veryClose ? " triggered-red" : inRange ? " triggered" : "");
      $(valId).textContent = `${cm} cm` + (inRange ? " (Alert)" : "");
      $(barId).style.width = `${pct}%`;
      $(barId).className = "dist-fill" + (veryClose ? " very-near" : inRange ? " near" : "");
    }
    paintDist(sn.distL, "tileDistL", "distLVal", "distLBar");
    paintDist(sn.distR, "tileDistR", "distRVal", "distRBar");

    const irActive = Boolean(sn.ir) || now < sn.irFlashUntil;
    const irEl = $("irVal");
    irEl.textContent = irActive ? "Detected (1)" : "Ready (0)";
    irEl.className = irActive ? "ir-hot" : "";

    const hbEl = $("hbVal");
    if (conn === "disconnected") {
      hbEl.textContent = "Not connected";
      hbEl.className = "";
    } else if (conn === "connecting") {
      hbEl.textContent = "Waiting for READY…";
      hbEl.className = "";
    } else if (S.uno.lastLineAt === 0) {
      hbEl.textContent = "No data yet";
      hbEl.className = "hb-stale";
    } else {
      const ageSec = Math.max(0, Math.round((now - S.uno.lastLineAt) / 1000));
      const tsStr = new Date(S.uno.lastLineAt).toLocaleTimeString([], { hour12: false });
      if (conn === "stale" || ageSec > 5) {
        hbEl.textContent = `Stale (${ageSec}s ago)`;
        hbEl.className = "hb-stale";
      } else {
        hbEl.textContent = ageSec <= 1 ? `${tsStr} (just now)` : `${tsStr} (${ageSec}s ago)`;
        hbEl.className = "hb-ok";
      }
    }

    // Deterrent Output Notice & Duration Selector
    const notice = $("outputNotice");
    const durSel = $("selManualDur");
    const durNote = $("durNote");
    if (conn === "connected-input") {
      notice.className = "output-notice input-only";
      notice.textContent = "⚠️ Outputs unavailable — input-only firmware (relays, servo, buzzer disconnected). Sensor logging & AI dry-run are active.";
      durSel.disabled = true;
      durNote.textContent = "(Outputs offline)";
    } else if (conn === "connected-full") {
      notice.className = "output-notice full-ready";
      const stTxt = S.act.kind === "seq"
        ? `Running CH ${S.act.channels.join(",")} (${Math.max(0, Math.ceil((S.act.endsAt - now) / 1000))}s left)`
        : S.act.kind === "cooldown"
          ? `Cooldown (${Math.max(0, Math.ceil((S.act.cooldownEndsAt - now) / 1000))}s left)`
          : S.act.kind === "test"
            ? "Health Test running (~5.2s)"
            : "Full firmware ready — fixed 6 s SEQ + 3 s cooldown";
      notice.textContent = "✅ " + stTxt;
      durSel.disabled = true;
      durNote.textContent = "(Firmware fixed 6 s)";
    } else if (conn === "stale") {
      notice.className = "output-notice stale";
      notice.textContent = "🔴 Uno link stale (> 5 s without data) — outputs locked for safety until telemetry resumes.";
      durSel.disabled = true;
      durNote.textContent = "(Link stale)";
    } else {
      notice.className = "output-notice";
      notice.textContent = "🖥️ Virtual Mode (no Uno connected) — manual controls run local UI simulation only.";
      durSel.disabled = false;
      durNote.textContent = "(Virtual sim)";
    }

    // Device List
    const outputsDisabled = (conn === "connected-input" || conn === "stale");
    $("devList").innerHTML = DEVICES.map((d) => {
      const isActive = d.relay ? S.act.channels.includes(d.id) : S.act.servoActive;
      const checked = S.en[d.id] ? "checked" : "";
      const stateTxt = isActive
        ? (S.act.origin === "virtual" ? "SIM ACTIVE" : "ACTIVE")
        : (outputsDisabled ? "Offline" : "Ready");
      const btnLabel = isActive ? "Stop" : (d.relay ? "Run" : "Test");
      return `
        <div class="dev-row ${isActive ? "active" : ""}">
          <div class="dev-left">
            <input class="dev-check" type="checkbox" ${checked} data-en-id="${d.id}" title="Include in Auto Guard">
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
        const originLbl = S.act.origin === "uno-ir" ? "Local IR Scare" : S.act.origin === "virtual" ? "Virtual Sim" : "Hardware SEQ";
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
          : (conn === "connected-input"
              ? "Standing guard (input-only dry-run mode — logging AI decisions)."
              : "Standing guard. Will start Level 1 when a pest is confirmed.");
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

    // Update diagnostics inside settings if rendered
    const fwEl = $("diagFirmware");
    if (fwEl) fwEl.value = `${conn} (${S.uno.firmware})`;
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
        <label for="diagFirmware">Detected Uno Firmware</label>
        <input id="diagFirmware" type="text" value="disconnected (none)" disabled>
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
      if (S.uno.firmware === "full" && S.act.kind === "seq" && S.act.origin === "host") {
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

    $("btnSimMotion").addEventListener("click", () => {
      const sample = "MOTION,PIR_L=1,PIR_R=0,DIST_L=115,DIST_R=290";
      const parsed = parseUnoLine(sample);
      applySensorFields(parsed.fields);
      S.sensors.motionFlashUntil = Date.now() + 2500;
      handleMotionEvent(parsed, true);
      paint();
      setTimeout(() => {
        if (!unoLink.port) {
          S.sensors.pirL = 0;
          S.sensors.distL = -1;
          S.sensors.distR = -1;
          paint();
        }
      }, 2800);
    });

    $("btnQuickScare").addEventListener("click", () => {
      fireManualChannels([1, 2, 3, 4], "Quick Scare (ALL)");
    });

    $("btnRand2").addEventListener("click", () => {
      const en = DEVICES.filter((d) => d.relay && S.en[d.id]).map((d) => d.id);
      const chosen = en.slice().sort(() => Math.random() - 0.5).slice(0, Math.min(2, en.length));
      fireManualChannels(chosen, "2 Random");
    });

    $("btnHealthTest").addEventListener("click", runHealthTest);

    document.querySelectorAll("[data-sim]").forEach((btn) => {
      btn.addEventListener("click", () => setSimulation(btn.dataset.sim, parseFloat(btn.dataset.val)));
    });

    $("devList").addEventListener("change", (e) => {
      const id = Number(e.target.dataset.enId);
      if (id) S.en[id] = e.target.checked;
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
        // Servo (A3) has no standalone serial command in Sentinels.ino; runs via SEQ or TEST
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

  // Expose internal API for deterministic testing & debugging (no external side effects)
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
  log("[SYS] Sentinels of the Field ready (Offline PWA · Protocol v2)", "info");
  loadModel();
  registerSW();
  mainLoop();
})();
