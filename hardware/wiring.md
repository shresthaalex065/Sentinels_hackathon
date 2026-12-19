# Hardware Wiring & Pin Map — Sentinels of the Field

All pin assignments below match the output-only Arduino Uno R3 firmware (`hardware/firmware/Sentinels.ino`) and [docs/PROTOCOL.md](../docs/PROTOCOL.md).

> **Camera-Only Architecture:** All detection is performed by the laptop webcam + offline 5-class AI model. No physical input sensors (PIR, HC-SR04, IR, or TEST button) are connected to the Uno.

## 1. Arduino Uno R3 Pin Table (Fixed)

| Uno Pin | Connects To | Mode / Function |
|---|---|---|
| **D0 (RX), D1 (TX)** | — | USB Serial (`115200` baud, 8N1, `\n` terminated) |
| **D2–D7, A0–A2** | — | **Unused** (not configured; no input sensors attached) |
| **D8** | Relay `IN1` (`CH1` / `K1`) | `OUTPUT`, **Active LOW** — **Alarm Buzzer** |
| **D9** | Relay `IN2` (`CH2` / `K2`) | `OUTPUT`, **Active LOW** — **Water Sprayer Pump** (`+ 1N4007` flyback diode) |
| **D10** | Relay `IN3` (`CH3` / `K3`) | `OUTPUT`, **Active LOW** — **LED Strobe Light** (`220–330 Ω` if bare LED) |
| **D11** | Relay `IN4` (`CH4` / `K4`) | `OUTPUT`, **Active LOW** — **Ultrasonic Repeller** (reserve / future) |
| **D12** | — | Unused |
| **D13** | Built-in LED | `OUTPUT` — Heartbeat LED (`500 ms` IDLE/COOLDOWN, `100 ms` RUNNING/TESTING) |
| **A3** | Servo Signal | `Servo.h` — Flag wave & nozzle sweep (`0°–180°`, `90°` home) |
| **A4, A5** | — | Unused |

---

## 2. Power & Grounding Architecture

```text
POWER BANK USB +5V ──► +5V RAIL (red)
POWER BANK USB GND ──► GND RAIL (blue/black)
UNO GND pin ─────────► GND RAIL   (EXACTLY ONE wire)
UNO 5V pin ──────────► NOT CONNECTED (leave empty)
LAPTOP USB ──────────► Uno USB socket (powers the Uno only)
```

1. **Uno Logic Power:** Powered **only by the laptop USB cable**. Never connect the Uno `5V` pin to the `+5V` rail (avoids back-feeding the laptop USB).
2. **External 5V Rail:** A **5V power bank** feeds the `+5V` and `GND` breadboard rails (`4.9–5.1 V`). The 4-channel relay module and the servo get `VCC` from `+5V` rail and `GND` from `GND` rail.
3. **Common Ground:** **Exactly one** wire connects Uno `GND` to the `GND` rail.
4. **Rail Protection:**
   - Place a **470µF electrolytic capacitor** near the servo (`+` leg to `+5V` rail, stripe `−` leg to `GND` rail).
   - Optional **100 Ω / 1 W** keep-alive resistor across `+5V` and `GND` rails if the power bank auto-offs at low load.
5. **Relay & Inductive Safety:**
   - `JD-VCC` jumper **ON**; inputs `IN1`–`IN4` are **Active LOW** (`LOW` = ON, `HIGH` = OFF).
   - `setup()` drives `D8`–`D11` `HIGH` **before** calling `pinMode(pin, OUTPUT)` so relays never click/chirp on boot or USB connect.
   - `COM1`–`COM4` connect to `+5V` rail; loads connect between `NO1`–`NO4` and `GND` rail (`NC1`–`NC4` empty).
   - **Water pump (`CH2`):** **1N4007** diode across pump wires (stripe/cathode end to pump `+` / `NO2`, other end to pump `−` / `GND`).
   - **Bare LED (`CH3`):** `220–330 Ω` series resistor (never straight across 5 V).
