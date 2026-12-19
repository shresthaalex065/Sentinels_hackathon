# Hardware Wiring & Pin Map — Sentinels of the Field

All pin assignments below match [docs/PROTOCOL.md](../docs/PROTOCOL.md) and the hardware build specification.

## 1. Arduino Uno R3 Pin Table

| Uno Pin | Direction | Component | Details |
|---|---|---|---|
| **USB (D0/D1)** | Bidirectional | Host Laptop Serial | `115200` baud, 8N1, `\n`-terminated ASCII; Uno powered by laptop USB |
| **D2** | Output | HC-SR04 Left (`TRIG`) | 10 µs trigger pulse |
| **D3** | Input | HC-SR04 Left (`ECHO`) | Echo pulse width (`~30 ms` timeout, max `~400 cm`) |
| **D4** | Output | HC-SR04 Right (`TRIG`) | 10 µs trigger pulse |
| **D5** | Input | HC-SR04 Right (`ECHO`) | Echo pulse width (`15 ms` gap between L/R reads) |
| **D6** | Input | HC-SR501 PIR Left | `1` = motion detected, `0` = clear |
| **D7** | Input | HC-SR501 PIR Right | `1` = motion detected, `0` = clear |
| **A0** | Input | IR Module | Close-range IR detection (active LOW by default) |
| **D8** | Output | Relay `CH1` (`IN1`) | **Active LOW** — Ultrasonic Repeller |
| **D9** | Output | Relay `CH2` (`IN2`) | **Active LOW** — LED Strobe |
| **D10** | Output | Relay `CH3` (`IN3`) | **Active LOW** — 5V Water Pump (**1N4007 flyback diode** across pump) |
| **D11** | Output | Relay `CH4` (`IN4`) | **Active LOW** — Active Buzzer |
| **A3** | Output (PWM) | Servo | Flag wave (`0–2 s`) & nozzle sweep (`1–3 s` when CH3 active); `90°` home |

> **Firmware note:** In [hardware/firmware/sentinels_uno.ino](firmware/sentinels_uno.ino) (unified draft sketch), `A0` and `A1` are also assigned to optional `SCARE`/`TEST` pushbuttons with `A2` for IR, while the input-only and full protocol specification in `docs/PROTOCOL.md` uses `A0` for the IR module. Do not modify the `.ino` files without coordinating with the hardware team.

---

## 2. Power & Grounding Architecture

1. **Uno Logic Power:** The Arduino Uno R3 is powered **only by the laptop USB cable** (which also carries `115200` baud serial telemetry).
2. **External 5V Actuator Rail:** A dedicated **5V power bank** feeds the relay `COM1`–`COM4` load rail, water pump, ultrasonic repeller, LED strobe, buzzer, and servo `VCC`.
3. **Rail Decoupling:** A **1000µF electrolytic capacitor** is connected across the external `+5V` rail and `GND` rail to absorb inrush spikes from the water pump and servo.
4. **Common Ground:** A **single ground wire** connects one Uno `GND` pin to the external 5V rail `GND` so logic signals (`D8`–`D11`, `A3`) share a clean reference without creating ground loops.
5. **Relay & Inductive Protection:**
   - Relay inputs `IN1`–`IN4` are **Active LOW** (`LOW` = ON, `HIGH` = OFF).
   - Relay `COM1`–`COM4` connect to the external `+5V` rail; loads connect to **NO** (Normally Open) contacts so all deterrents default OFF on reset.
   - The 5V water pump on `CH3` **must** have a **1N4007 flyback diode** across its terminals (cathode stripe to `+5V`, anode to pump `-`) to prevent voltage spikes from resetting the Uno.
