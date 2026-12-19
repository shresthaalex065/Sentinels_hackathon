<p align="center">
  <img src="assets/logo.svg" alt="Sentinels of the Field Logo" width="84" height="84">
</p>

<h1 align="center">Sentinels of the Field</h1>

<p align="center">
  <strong>Offline-First AI Crop Guardian &amp; Arduino Uno R3 Wildlife Deterrent</strong><br>
  <em>ISTS CATALYST 12-Hour Hackathon · SOS Hermann Gmeiner School Gandaki</em>
</p>

---

## Overview for Judges

Farmers face recurring crop losses from monkeys, birds, and rodents—often at night and in fields with no reliable internet. Cloud-dependent AI cameras fail offline, add latency, and raise privacy concerns.

**Sentinels of the Field** solves this with a **100% offline-first Progressive Web App (`src/`)** paired with an **Arduino Uno R3 (`hardware/`)** over USB Web Serial (`115200` baud, 8N1). All AI inference runs locally in the browser using vendored TensorFlow.js and a 5-class Teachable Machine model—with **zero external URLs, zero CDNs, and zero cloud dependencies**.

## Key Features

- **100% Offline-First PWA:** Pre-cached via `src/sw.js` (`sentinels-v3`) and `src/manifest.json` with locally vendored `src/lib/tf.min.js` and `src/lib/teachablemachine-image.min.js`.
- **5-Class On-Device AI:** Classifies live webcam frames (`224×224`) into `Monkey`, `Birds`, `Rodents`, `Human`, and `Normal`.
- **Human Safety Shield:** If `Human` confidence reaches `0.50` (`humanThr`), all deterrents are immediately suppressed, Auto Guard enters `HUMAN SAFE HOLD`, and an urgent `STOP` is sent on full firmware.
- **Strict Protocol & Safety Gating (`UnoLink`):** Auto-detects `READY,SENSORS,UNO` (input-only) vs. `READY,SENTINELS,UNO` (full relays + servo). Never sends `SEQ`, `STOP`, or `TEST` to input-only firmware, and never injects duration arguments into `SEQ`.
- **Anti-Habituation Escalation:** Cycles deterrent channels (`CH1`–`CH4`) across repeated detections while respecting the firmware's fixed `6 s` run + `3 s` cooldown (`9 s` minimum cycle).
- **Day & Night Farm UX:** High-contrast Day/Night SVG themes (`bg-day.svg` / `bg-night.svg`), traffic-light status, `Escape` emergency stop, and **Simulation Lock** for safe dry-runs.

## Quick Start (Offline Dashboard)

1. *(Optional)* Validate a 5-class Teachable Machine export placed in `src/model/`:
   ```bash
   python3 tests/verify_model.py
   ```
2. Start the local HTTP server (required for Web Serial & Service Worker):
   ```bash
   python3 -m http.server 8000 --directory src
   ```
3. Open `http://localhost:8000` in **Chrome** or **Edge** on desktop.
4. Close the Arduino IDE Serial Monitor, plug in the Uno R3, and click **Connect Uno** (or test in **Virtual** mode).

## Repository Structure

```text
sentinels/
├── assets/                 # Project logo (logo.png, logo.svg), Day/Night SVGs, architecture.svg
├── docs/                   # PROTOCOL.md, architecture.md, PROGRESS.md, sprint-plan.md
├── hardware/
│   ├── BOM.md              # Bill of Materials (Uno R3, sensors, 4-ch relay, pump + 1N4007, power)
│   ├── wiring.md           # Pin table & external 5V rail + common GND guide
│   └── firmware/           # Untouched Arduino sketches
├── src/                    # Runnable offline PWA (index.html, app.js, sw.js, lib/, model/)
├── tests/                  # Automated protocol, safety-gating, model & offline PWA tests
├── tools/                  # serial_logger.py, sensor_simulator.py, build_docs.py
├── .gitignore
├── LICENSE                 # MIT License
├── README.md
├── documentation.pdf       # Technical documentation (generated from tools/build_docs.py)
├── presentation.pdf        # 9-slide ISTS CATALYST pitch deck (generated from tools/build_docs.py)
└── requirements.txt        # Python dependencies (pyserial, fpdf2)
```

## Hardware & Wiring Summary

| Uno Pin | Component | Notes |
|---|---|---|
| `D2` / `D3` | HC-SR04 Left (`TRIG` / `ECHO`) | Ultrasonic distance (cm) |
| `D4` / `D5` | HC-SR04 Right (`TRIG` / `ECHO`) | Ultrasonic distance (cm) |
| `D6` / `D7` | HC-SR501 PIR Left / Right | Passive infrared motion (`0`/`1`) |
| `A0` | IR Module | Close-range / touchless trigger |
| `D8`–`D11` | 4-Ch 5V Active-LOW Relay (`CH1`–`CH4`) | Ultrasonic repeller, LED strobe, 5V pump + `1N4007` diode, buzzer |
| `A3` | Servo (PWM) | Flag wave & nozzle sweep (`90°` home) |

- **Power:** Uno R3 is powered by laptop USB; actuators run on an external **5V power bank** decoupled with a **1000µF capacitor** and tied to the Uno with a **single common GND wire**. See [hardware/wiring.md](hardware/wiring.md) and [hardware/BOM.md](hardware/BOM.md).

## Running Tests & Simulator Tools

```bash
# Run all automated Python + Node.js tests
python3 -m unittest discover -s tests -v

# Dry-run PROTOCOL.md serial lines without hardware
python3 tools/sensor_simulator.py --mode input --demo
python3 tools/sensor_simulator.py --mode full --demo

# Log real Uno serial telemetry to motion_log.txt
python3 tools/serial_logger.py
```

## Team Roles (SOS HGS Gandaki)

| Member | Role | Contributions |
|---|---|---|
| **Labin Poudel Chhetri** | Website Builder | Offline PWA shell, Day/Night UI, `sw.js`, Web Serial `UnoLink`, safety gating |
| **Alex Shrestha** | AI Trainer | 5-class dataset collection, Teachable Machine training, `verify_model.py` |
| **Samrat Paudel** | Hardware Manager | Arduino Uno R3 wiring, sensor & relay integration, power rail protection |
| **Kanchan Sorali Magar** | Presenter & Firmware | Arduino sketches, `documentation.pdf`, `presentation.pdf`, live demo |
