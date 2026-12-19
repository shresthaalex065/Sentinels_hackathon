# Sentinels of the Field — Serial Protocol (Uno R3 ↔ Host Laptop)

**Link:** USB serial, **115200 baud, 8N1**, ASCII text, one message per line, `\n` terminated (`\r` is ignored).  
The Uno has no real-time clock — the host adds timestamps.

**Architecture:** Camera-Only Edge AI (`src/`) → Web Serial → Output-Only Arduino Uno R3 (`hardware/firmware/Sentinels.ino`). No physical input sensors are connected or polled.

---

## 1. Handshake & Heartbeat

1. Opening the Web Serial port resets the Uno (`1–3 s`).
2. Uno prints `READY,SENTINELS,UNO` on startup.
3. Host sends `PING` and `STATUS?` (and if `READY` was missed after `3 s`, probes with `PING` and `STATUS?`).
4. Uno prints `HB,<millis>` every `2000 ms` in **all** states (`IDLE`, `RUNNING`, `COOLDOWN`, `TESTING`) so the dashboard always knows the link is alive. Host marks the link stale after `6000 ms` of silence.

---

## 2. Uno → Host Messages

| Line | When | Example |
|---|---|---|
| `READY,SENTINELS,UNO` | Once at boot / reset | `READY,SENTINELS,UNO` |
| `HB,<millis>` | Every `2000 ms` in all states | `HB,14021` |
| `PONG` | Reply to `PING` | `PONG` |
| `STATUS,<STATE>,SEQ=<lastMask>` | Reply to `STATUS?` | `STATUS,IDLE,SEQ=1,2,3` |
| `ACK,SEQ,<channels>` | `SEQ:...` accepted | `ACK,SEQ,1,2,3` |
| `DONE,SEQ` | `6 s` sequence finished (relays OFF, servo `90°`, entering `3 s` cooldown) | `DONE,SEQ` |
| `ACK,STOP` | `STOP` executed in any state (relays OFF, servo `90°`, state `IDLE`) | `ACK,STOP` |
| `ACK,TEST` | `TEST` accepted | `ACK,TEST` |
| `TEST,DONE` | Sequential relay + servo test finished (`~5.2 s`) | `TEST,DONE` |
| `ERR,EMPTY_SEQ` | `SEQ:` contained no valid digits `1`–`4` | `ERR,EMPTY_SEQ` |
| `ERR,BUSY` | `SEQ:` or `TEST` sent while `RUNNING` or `TESTING` | `ERR,BUSY` |
| `ERR,UNKNOWN,<CMD>` | Unrecognised command | `ERR,UNKNOWN,FOO` |

- `<STATE>` = `IDLE`, `RUNNING`, `COOLDOWN`, or `TESTING`.
- `<lastMask>` = comma-separated ascending digits `1`–`4`, or `-` when none.

---

## 3. Host → Uno Commands

Commands are trimmed, case-insensitive, and `\n`-terminated (48-byte command buffer).

| Command | Effect |
|---|---|
| `PING` | Replies `PONG` |
| `STATUS?` | Replies `STATUS,<STATE>,SEQ=<lastMask>` |
| `SEQ:1,2,3` | Turns selected relays (`1`–`4`) ON for `6000 ms` (`SEQ_MS = 6000`); runs servo choreography; ends with `DONE,SEQ` and `3000 ms` `COOLDOWN` |
| `SEQ:ALL` | Turns all four relays (`1,2,3,4`) ON for `6000 ms` |
| `STOP` | Valid in **every** state: immediately turns all relays OFF, homes servo (`90°`), sets state `IDLE`, replies `ACK,STOP` (never emits a delayed `DONE,SEQ`) |
| `TEST` | Pulses `CH1` → `CH2` → `CH3` → `CH4` (`800 ms` each), then sweeps servo `0°→180°→0°` (`2000 ms`), homes `90°`, replies `TEST,DONE` (`~5.2 s` total) |

- **No duration argument:** The host never appends a duration to `SEQ`.
- **Non-blocking `loop()`:** `STOP` is processed instantaneously even during `RUNNING` or `TESTING`.

---

## 4. Channel Map & Servo Choreography

| Channel | Pin | Load | Default in UI |
|---|---|---|---|
| `CH1` | `D8` (`IN1`) | Alarm Buzzer | Checked (`ON`) |
| `CH2` | `D9` (`IN2`) | Water Sprayer Pump (`+ 1N4007`) | Checked (`ON`) |
| `CH3` | `D10` (`IN3`) | LED Strobe Light | Checked (`ON`) |
| `CH4` | `D11` (`IN4`) | Ultrasonic Repeller (reserve) | Unchecked (`OFF`) |
| `Servo` | `A3` | Flag / Nozzle Servo (`90°` home) | Auto-driven |

- **If `CH2` (pump) is in the mask:** wave flag `0–1 s`, sweep nozzle `0°→180°→0°` from `1–3 s`, then home `90°`.
- **If `CH2` is not in the mask:** wave flag `0–2 s`, then home `90°`.
