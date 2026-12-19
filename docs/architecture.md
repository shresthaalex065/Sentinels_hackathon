# System Architecture — Sentinels of the Field

![System Architecture](../assets/architecture.svg)

## 1. Offline-First 5-Class AI Pipeline (`src/`)

1. **Zero-CDN Runtime:** `src/lib/tf.min.js` and `src/lib/teachablemachine-image.min.js` are vendored locally and precached by `src/sw.js` (`sentinels-v3`). No external network requests are made.
2. **Camera Capture:** `getUserMedia()` feeds frames every `350 ms` into the local `224×224` Teachable Machine image model in `src/model/`.
3. **Canonical 5-Class Mapping:** Model labels are normalized into five canonical classes:
   - **Pests:** `Monkey`, `Birds`, `Rodents`
   - **Protected:** `Human`
   - **Safe:** `Normal`

## 2. Human Safety Shield

Human safety overrides every other rule in `src/app.js`:

- If `Human` probability reaches `humanThr` (default `0.50`) or `Human` is the top class at `>= humanThr`:
  - The dashboard enters `HUMAN SAFE HOLD` (`light = "h"`).
  - Auto Guard and manual deterrents are immediately suppressed.
  - On **full** firmware (`READY,SENTINELS,UNO`), an urgent `STOP` command is sent immediately.
  - On **input-only** firmware (`READY,SENSORS,UNO`), no `STOP` command is sent (per protocol safety gating) and local UI/virtual simulation is halted.

## 3. Uno R3 Handshake: Input-Only vs. Full Firmware

Per [docs/PROTOCOL.md](PROTOCOL.md), opening the `115200` baud Web Serial port resets the Uno (`1–3 s` boot). `UnoLink` in `src/app.js` detects the firmware from the `READY` line (or `STATUS?` fallback):

| Firmware | Boot Line | Allowed Host Commands | Safety Rule |
|---|---|---|---|
| **Input-Only** (`03_sensors_only.ino`) | `READY,SENSORS,UNO` | `PING`, `STATUS?`, `STREAM:ON`, `STREAM:OFF` | **Never** send `SEQ:...`, `STOP`, or `TEST` |
| **Full** (`Sentinels.ino`) | `READY,SENTINELS,UNO` | `PING`, `STATUS?`, `SEQ:<mask>`, `SEQ:ALL`, `STOP`, `TEST` | Fixed `6 s` `SEQ` (`SEQ_MS = 6000`); never append duration (`selManualDur` is only for local virtual simulation) |

### Anti-Habituation Escalation
When Auto Guard is active on full firmware and a pest persists across consecutive frames (`frames = 3`, `thr = 0.85`), the host escalates deterrent channels across `CH1`–`CH4` while respecting the `6 s` run + `3 s` cooldown (`9 s` minimum cycle) and blocking `SEQ` if the serial link is stale (`> 5 s` without telemetry).
