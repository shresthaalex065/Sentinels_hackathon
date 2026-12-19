# Sentinels of the Field — Current Progress

## Completed
- **Offline-First PWA (`src/`)**:
  - Zero external URLs or CDNs; runs from `python3 -m http.server 8000 --directory src`.
  - Vendored `src/lib/tf.min.js` (TensorFlow.js 3.21.0) and `src/lib/teachablemachine-image.min.js` (`@teachablemachine/image` 0.8.6).
  - Cache-first Service Worker (`src/sw.js`, cache `sentinels-v3`) and `src/manifest.json`.
  - Day & Night themes (`src/bg-day.svg`, `src/bg-night.svg`) for sunlit field and night visibility.
  - 5-class AI pipeline (`Monkey`, `Birds`, `Rodents`, `Human`, `Normal`) with **Human Safety Shield** (`humanThr = 0.50`) and **Simulation Lock**.
- **Web Serial `UnoLink` (`src/app.js`)**:
  - Implements `docs/PROTOCOL.md` (`115200` baud, 8N1, newline-delimited).
  - Automatic firmware detection (`READY,SENSORS,UNO` input-only vs. `READY,SENTINELS,UNO` full build).
  - Strict safety gating: never sends `SEQ`, `STOP`, or `TEST` to input-only firmware; never injects duration arguments into `SEQ`.
  - Handles comma-containing `SEQ=1,3,4` inside `STATUS` lines, stale-link detection (`> 5 s`), and `STOP` emergency override (`Escape` key).
- **Hardware Documentation & Firmware (`hardware/`)**:
  - `hardware/BOM.md` and `hardware/wiring.md` aligned with `docs/PROTOCOL.md`.
  - Untouched Arduino sketch organized under `hardware/firmware/sentinels_uno.ino`.
- **Tools & Automated Tests (`tools/`, `tests/`)**:
  - `tools/serial_logger.py` for standalone USB serial logging to `motion_log.txt`.
  - `tools/sensor_simulator.py` for dry-running `PROTOCOL.md` lines without hardware.
  - Automated unit tests in `tests/` covering protocol parsing, safety gating, 5-class mapping + Human Safety Shield, and `tests/verify_model.py`.

## Pending / Known Limitations
- **Teachable Machine Export (`src/model/`)**: Populated and verified with `python3 tests/verify_model.py` (`model.json`, `metadata.json`, `weights.bin` = `2.06 MB`, 5 classes: `Monkey`, `Human`, `Rodents`, `Birds`, `Normal`, `imageSize = 224`).
- **Full Actuator Firmware Reflash**: `03_sensors_only.ino` (input-only) is the current sensor-only build; merged full firmware ([hardware/firmware/Sentinels.ino](../hardware/firmware/Sentinels.ino)) is ready to flash when the 4-channel relay module and servo are tested live.
