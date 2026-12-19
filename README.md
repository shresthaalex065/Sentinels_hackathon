<p align="center">
  <img src="assets/logo.svg" alt="Sentinels of the Field Logo" width="84" height="84">
</p>

<h1 align="center">Sentinels of the Field</h1>

<p align="center">
  <strong>Camera-Only Offline AI Crop Guardian &amp; Arduino Uno R3 Output Controller</strong><br>
  <em>ISTS CATALYST 12-Hour Hackathon · SOS Hermann Gmeiner School Gandaki</em>
</p>

---

## Overview

**Sentinels of the Field** is a **100% offline-first Progressive Web App (`src/`)** paired with an **output-only Arduino Uno R3 (`hardware/firmware/Sentinels.ino`)** over USB Web Serial (`115200` baud, 8N1).

> **Camera-Only Detect → Confirm → Repel Pipeline:**  
> **Laptop Webcam → Offline 5-Class Teachable Machine AI (`Monkey`, `Birds`, `Rodents`, `Human`, `Normal`) → Web Serial (`115200` baud, `8N1`) → Arduino Uno R3 → 4-Channel Active-LOW Relay Module + Servo**

All AI inference runs locally in the browser using vendored TensorFlow.js and a 5-class Teachable Machine model—with **zero external URLs, zero CDNs, and zero cloud dependencies**.

## Key Features

- **100% Offline-First PWA:** Pre-cached via `src/sw.js` (`sentinels-v5`) and `src/manifest.json` with locally vendored `src/lib/tf.min.js` and `src/lib/teachablemachine-image.min.js`.
- **5-Class On-Device AI:** Classifies live webcam frames every `350 ms` into `Monkey`, `Birds`, `Rodents`, `Human`, and `Normal`.
- **Human Safety Shield:** If `Human` confidence reaches `0.50` (`humanThr`), all deterrents are blocked, Auto Guard enters `HUMAN SAFE HOLD`, and an urgent `STOP\n` is sent immediately bypassing the write queue.
- **Output-Only Arduino Uno Link (`UnoLink`):** Connects to `READY,SENTINELS,UNO` at `115200` baud, monitors `HB,<millis>` every `2 s` (stale after `6 s`), and drives fixed `6 s` `SEQ` bursts + `3 s` cooldown.
- **Anti-Habituation Escalation:** Rotates enabled channels (`CH1`–`CH3` on by default, `CH4` reserve off by default) and escalates (`Level 1` → `2` → `3`) only if the pest remains during the `5 s` re-check window.
- **Day & Night Farm UX:** High-contrast Day/Night SVG themes (`bg-day.svg` / `bg-night.svg`), traffic-light status, `Escape` emergency stop, and **Simulation Lock** for safe dry-runs.

## Quick Start (Offline Dashboard)

1. Flash `hardware/firmware/Sentinels.ino` to your Arduino Uno R3, then **close** the Arduino IDE Serial Monitor.
2. *(Optional)* Validate the 5-class Teachable Machine export in `src/model/`:
   ```bash
   python3 tests/verify_model.py
   ```
3. Start the local HTTP server (required for Web Serial & Service Worker):
   ```bash
   python3 -m http.server 8000 --directory src
   ```
4. Open `http://localhost:8000` in **Chrome** or **Edge** on desktop.
5. Click **Start Camera**, click **Connect Uno** (or test in **Virtual Mode**), and turn on **Auto Guard**.

## Hardware & Wiring Summary (Output-Only)

| Uno Pin | Component | Notes |
|---|---|---|
| `D8` (`IN1`) | CH1 — Alarm Buzzer | Active LOW (`LOW` = ON, `HIGH` = OFF) |
| `D9` (`IN2`) | CH2 — Water Sprayer Pump | Active LOW + `1N4007` flyback diode |
| `D10` (`IN3`) | CH3 — LED Strobe Light | Active LOW (`220–330 Ω` if bare LED) |
| `D11` (`IN4`) | CH4 — Ultrasonic Repeller | Active LOW (reserve / unchecked by default) |
| `A3` | Flag / Nozzle Servo | `0°–180°`, home = `90°` |
| `D13` | Built-in Heartbeat LED | `500 ms` IDLE/COOLDOWN, `100 ms` RUNNING/TESTING |

- **Power:** Uno R3 is powered by laptop USB; the relay module and servo run on an external **5V power bank** decoupled with a **470µF capacitor** and tied to the Uno with a **single common GND wire**. See [hardware/wiring.md](hardware/wiring.md) and [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Running Tests & Simulator Tools

```bash
# Run all automated Python + Node.js tests
python3 -m unittest discover -s tests -v

# Dry-run PROTOCOL.md output-controller serial lines without hardware
python3 tools/sensor_simulator.py --demo
```
