# Sentinels of the Field — Serial Protocol (Uno R3 ↔ host laptop)

**Link:** USB serial, **115200 baud, 8N1**, ASCII text, one message per line, `\n` terminated (`\r` is ignored).
The Uno has no clock — the host adds timestamps.

**Two firmware builds exist.** The host must detect which one is running and only send commands it supports.

| Build | File | Boot line | Outputs | Telemetry |
|---|---|---|---|---|
| **Input-only (currently flashed)** | `03_sensors_only/03_sensors_only.ino` | `READY,SENSORS,UNO` | none (relays/servo/buzzer removed) | `SENSORS` every 1 s + `STREAM:ON/OFF` |
| **Full (relays + servo)** | `Sentinels/Sentinels.ino` | `READY,SENTINELS,UNO` | 4 relays + servo, local IR SCARE | no `SENSORS` yet; full build will be updated to add it |

The full build will be re-flashed only when the relay module, servo and buzzer are reattached. Until then the Uno answers only with the **input-only** protocol.

---

## 1. Firmware detection

Use the first `READY` line after the port opens (opening the port resets the Uno; wait up to ~3 s):

- `READY,SENSORS,UNO` → **input-only** → live sensors + events, **no physical outputs**. Never send `SEQ:...`, `STOP` or `TEST`.
- `READY,SENTINELS,UNO` → **full** → sensor events + actuator commands available.
- Fallback if `READY` was missed: send `STATUS?`.
  - `STATUS,IDLE|RUNNING|COOLDOWN|TESTING,...` → full
  - `STATUS,PIR_L=...,PIR_R=...,DIST_L=...,DIST_R=...,IR=...` → input-only

---

## 2. Input-only build — current

### Uno → host

| Line | When | Example |
|---|---|---|
| `READY,SENSORS,UNO` | once at boot / reset | `READY,SENSORS,UNO` |
| `SENSORS,PIR_L=<0/1>,PIR_R=<0/1>,DIST_L=<cm>,DIST_R=<cm>,IR=<0/1>` | every 1000 ms while stream is ON | `SENSORS,PIR_L=0,PIR_R=0,DIST_L=123,DIST_R=98,IR=0` |
| `MOTION,PIR_L=<0/1>,PIR_R=<0/1>,DIST_L=<cm>,DIST_R=<cm>` | PIR high or `0 < dist < 200 cm`; max once per 2 s | `MOTION,PIR_L=0,PIR_R=1,DIST_L=45,DIST_R=-1` |
| `IR,DETECTED` | IR edge (default active LOW); max once per 500 ms | `IR,DETECTED` |
| `STATUS,PIR_L=...,PIR_R=...,DIST_L=...,DIST_R=...,IR=...` | reply to `STATUS?` | ✅ |
| `PONG` | reply to `PING` | `PONG` |
| `ACK,STREAM,ON` / `ACK,STREAM,OFF` | reply to `STREAM:ON/OFF` | `ACK,STREAM,ON` |
| `ERR,UNKNOWN,<CMD>` | unrecognised command | `ERR,UNKNOWN,FOO` |

### Host → Uno (input-only)

| Command | Effect |
|---|---|
| `PING` | replies `PONG` |
| `STATUS?` | one `STATUS,...` snapshot |
| `STREAM:ON` | start 1 s `SENSORS` lines (stream is ON by default after boot) |
| `STREAM:OFF` | stop 1 s `SENSORS` lines (events still sent) |

### Fields

| Field | Meaning |
|---|---|
| `PIR_L`, `PIR_R` | `1` = PIR sees motion, `0` = clear |
| `DIST_L`, `DIST_R` | cm; `-1` = no echo / out of range (~400 cm max) |
| `IR` | `1` = IR currently sees an object, `0` = clear |

Commands are trimmed, case-insensitive, newline-terminated (`PING\n`). Send ASCII, not CRLF-dependent.

---

## 3. Full build — when relays/servo are reattached

### Uno → host

| Line | When | Example |
|---|---|---|
| `READY,SENTINELS,UNO` | boot / reset | `READY,SENTINELS,UNO` |
| `MOTION,PIR_L=...,PIR_R=...,DIST_L=...,DIST_R=...` | sensor trigger while IDLE; max once per 2 s | `MOTION,PIR_L=0,PIR_R=1,DIST_L=45,DIST_R=-1` |
| `SCARE,FIRED,<channels>` | IR edge triggered a local sequence (uses last sequence mask, or ALL if none yet) | `SCARE,FIRED,1,2,3,4` |
| `ACK,SEQ,<channels>` | host `SEQ` accepted | `ACK,SEQ,1,3,4` |
| `DONE,SEQ` | 6 s sequence finished (relays OFF, servo home) | `DONE,SEQ` |
| `ACK,STOP` | `STOP` executed (relays OFF, servo home) | `ACK,STOP` |
| `ACK,TEST` | `TEST` accepted | `ACK,TEST` |
| `TEST,START` | optional A1 TEST button pressed | `TEST,START` |
| `TEST,DONE` | sequential relay + servo test finished (~5.2 s) | `TEST,DONE` |
| `STATUS,<STATE>,PIR_L=...,PIR_R=...,DIST_L=...,DIST_R=...,SEQ=<mask>` | reply to `STATUS?` | `STATUS,IDLE,PIR_L=0,PIR_R=1,DIST_L=45,DIST_R=-1,SEQ=1,3,4` |
| `PONG` | reply to `PING` | `PONG` |
| `ERR,EMPTY_SEQ` / `ERR,BUSY` / `ERR,UNKNOWN,<CMD>` | error replies | `ERR,BUSY` |

- `<STATE>` = `IDLE`, `RUNNING`, `COOLDOWN` or `TESTING`.
- `<channels>` is a comma-separated list of `1`–`4`, or `-` when none. Because the channel list contains commas, parse `STATUS` with `startsWith` + scanning, **not** a fixed column count.
- `SEQ` field in `STATUS` is the **last** sequence mask (e.g. `1,3,4`) or `-`, not the currently active mask.
- `DIST_L`/`DIST_R` are refreshed only while IDLE in this build; they may be stale while RUNNING/TESTING.

### Host → Uno (full)

| Command | Effect |
|---|---|
| `SEQ:1,3,4` | relays CH1, CH3, CH4 ON for 6 s; servo animation; ends with `DONE,SEQ` |
| `SEQ:ALL` | all four channels ON for 6 s |
| `STOP` | all relays OFF, servo home, state IDLE; `ACK,STOP` (safe in any state) |
| `TEST` | CH1 → CH2 → CH3 → CH4 for 800 ms each, then servo sweep 2 s; `ACK,TEST` … `TEST,DONE` |
| `PING` | `PONG` |
| `STATUS?` | `STATUS,...` snapshot |

`SEQ` errors: no valid digits → `ERR,EMPTY_SEQ`; state `RUNNING` or `TESTING` → `ERR,BUSY`.
There is **no duration argument** — the host cannot change the 6 s length with `SEQ`. Do not send `SEQ:1,3,4,5000`.

### Channels and sequence behaviour

| Channel | Relay pin | Load (when fitted) |
|---|---|---|
| CH1 | D8 (IN1) | Buzzer |
| CH2 | D9 (IN2) | Water pump (+ 1N4007 flyback diode) |
| CH3 | D10 (IN3) | LED strobe (220–330 Ω resistor if bare LED) |
| CH4 | D11 (IN4) | Ultrasonic repeller (future / reserve) |
| Servo | A3 | Flag / nozzle |

- Relays are **active LOW**; relay COM1–COM4 → +5V rail, loads on NO contacts.
- Sequence: 6 s (`SEQ_MS = 6000`); relays in the mask are ON immediately.
- Servo: flag wave 0–2 s; if CH2 (pump) is included, nozzle sweep from t = 1 s to 3 s; then home (90°).
- After `DONE,SEQ` the firmware enters **COOLDOWN for 3 s**, then IDLE. `SEQ` during COOLDOWN is accepted by the firmware (only RUNNING/TESTING reply `ERR,BUSY`), but the host should still wait at least ~9 s between host-triggered sequences (6 s run + 3 s cooldown).
- IR is handled **inside the Uno** in the full build: an IR edge while IDLE fires a local sequence immediately and prints `SCARE,FIRED,...`. The host cannot prevent that first pulse; `STOP` can end it if necessary. (Optional: merge later so IR is host-confirmed if policy requires.)
- The full build currently does **not** emit `SENSORS`/`IR,DETECTED` and does not accept `STREAM:ON/OFF`. Hardware team will add `STREAM:ON/OFF` + 1 s `SENSORS` before re-flashing with outputs. Host fallback: poll `STATUS?` every 1 s when no `SENSORS` line arrives for >1.5 s, and treat `ERR,UNKNOWN,STREAM:ON` as harmless on the older full build.

---

## 4. Host integration rules (website/AI)

1. **Connect:** `navigator.serial.requestPort()` → `port.open({ baudRate: 115200 })` → read newline-delimited lines with a buffer. Opening resets the Uno; expect `READY` within ~1–3 s.
2. **Handshake:** on `READY`, reset UI state, send `PING`, `STATUS?`, `STREAM:ON` (input-only; harmless unknown on old full). Wait for `PONG`.
3. **Telemetry:** parse `SENSORS` / `STATUS` / `MOTION` by prefix; split key=value tokens safely; handle partial lines across chunks; ignore unknown fields.
4. **Health:** update "last heartbeat" on every valid line; mark Uno stale/disconnected after ~5 s with no data.
5. **On `MOTION`:** log with host timestamp → capture a webcam frame → run the 5-class model → if Human is high, safety-hold and `STOP` if a host sequence is running → else if Auto Guard is ON and top class is a pest above threshold, choose channels and (only if full firmware) send `SEQ:...`.
6. **On `IR,DETECTED`:** log the trigger. Input-only has no outputs. On full firmware IR produces `SCARE,FIRED,...`; log that and reflect active channels in the UI.
7. **On `ACK,SEQ` / `DONE,SEQ` / `ERR,BUSY` / `TEST,DONE` / `STOP`:** update actuator state and timers. Never queue a second `SEQ` while one is active.
8. **Never send output commands to input-only firmware.** Show a clear "outputs unavailable — input-only firmware" state instead.
9. **STOP** is the emergency action: on full firmware send `STOP`; always cancel host timers/AI queue and update UI.
10. **Disconnect/reconnect:** cancel reader/writer, close port, clear active sequence state, allow reconnect without reloading the page.

---

## 5. Timing summary

| Event | Rate / duration |
|---|---|
| `SENSORS` telemetry (input-only; full after merge) | 1 per second |
| `MOTION` | max 1 per 2 s; only while IDLE on full build |
| `IR,DETECTED` (input-only) | max 1 per 500 ms |
| `SEQ` duration / cooldown (full) | 6 s / 3 s |
| `TEST` duration (full) | 4 × 800 ms + 2 s ≈ 5.2 s |
| Ultrasonic read timeout | 30 ms (~5 m max), 15 ms gap between sensors |

---

## 6. Minimal Python reader (input-only reference)

```python
import serial

ser = serial.Serial("/dev/ttyUSB0", 115200, timeout=1)

def send(cmd: str) -> None:
    ser.write((cmd + "\n").encode())

while True:
    line = ser.readline().decode("ascii", "ignore").strip()
    if not line:
        continue

    if line.startswith(("SENSORS", "STATUS")):
        fields = {}
        for tok in line.split(",")[1:]:
            if "=" in tok:
                k, v = tok.split("=", 1)
                fields[k] = v
        print("PIR:", fields.get("PIR_L"), fields.get("PIR_R"),
              "DIST:", fields.get("DIST_L"), fields.get("DIST_R"),
              "IR:", fields.get("IR"))

    elif line.startswith("MOTION"):
        print("MOTION:", line)

    elif line == "IR,DETECTED":
        print("IR triggered")

    elif line == "READY,SENSORS,UNO":
        send("PING")
        send("STREAM:ON")
```
