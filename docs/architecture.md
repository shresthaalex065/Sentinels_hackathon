# System Architecture — Sentinels of the Field

![System Architecture](../assets/architecture.svg)

## 1. Camera-Only Offline-First 5-Class AI Pipeline (`src/`)

1. **Zero-CDN Runtime:** `src/lib/tf.min.js` and `src/lib/teachablemachine-image.min.js` are vendored locally and precached by `src/sw.js` (`sentinels-v5`). No external network requests are made.
2. **Camera Capture:** `getUserMedia()` feeds frames every `350 ms` into the local `224×224` Teachable Machine image model in `src/model/`.
3. **Canonical 5-Class Mapping:** Model labels are normalized into five canonical classes:
   - **Pests:** `Monkey`, `Birds`, `Rodents`
   - **Protected:** `Human`
   - **Safe:** `Normal`

## 2. Human Safety Shield

Human safety overrides every other rule in `src/app.js`:

- If `Human` probability reaches `humanThr` (default `0.50`) or `Human` is the top class at `>= humanThr`:
  - The dashboard enters `HUMAN SAFE HOLD` (`light = "h"`), displays the blue safety banner, and blocks all deterrent buttons.
  - Auto Guard pauses in the `hold` phase.
  - If the Uno is running (`RUNNING`/`TESTING`), an urgent `STOP\n` is sent immediately bypassing the write queue.

## 3. Uno R3 Output Controller (`hardware/firmware/Sentinels.ino`)

Per [docs/PROTOCOL.md](PROTOCOL.md), opening the `115200` baud Web Serial port resets the Uno (`1–3 s` boot) and emits `READY,SENTINELS,UNO`, followed by `HB,<millis>` every `2000 ms`:

- **Output-Only Hardware:** Only `D8–D11` (CH1–CH4 active-LOW relays), `A3` (flag/nozzle servo), and `D13` (heartbeat LED) are configured. No physical input sensors are wired or polled.
- **Anti-Habituation Escalation:** When Auto Guard is ON and a pest (`Monkey`, `Birds`, `Rodents`) scores `>= 0.80` for `3` consecutive frames (`~1 s`), `src/app.js` rotates enabled channels (`CH1–CH3` checked by default; `CH4` unchecked by default), sends `SEQ:<channels>\n` (or `SEQ:ALL\n`), waits `6 s` (`DONE,SEQ`) + `3 s` cooldown, and re-checks for `5 s` to escalate (`Level 1` → `Level 2` → `Level 3`) only if the pest remains.
