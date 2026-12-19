# Bill of Materials (BOM) — Sentinels of the Field

This list covers the microcontroller, perimeter sensors, deterrent actuators, and power protection components used in the hardware prototype.

## 1. Controller & Compute

| Qty | Component | Role | Notes |
|---:|---|---|---|
| 1 | **Arduino Uno R3** | Field sensor & actuator controller | Powered via host laptop USB-B cable (`115200` baud, 8N1) |
| 1 | **Host Laptop + Webcam** | Offline AI & Web Serial host | Runs `src/` PWA in Chrome/Edge; no internet required |

## 2. Perimeter Sensors

| Qty | Component | Role | Pin Mapping |
|---:|---|---|---|
| 2 | **HC-SR04 Ultrasonic Sensor** | Left & Right distance ranging | Left: `D2`/`D3`, Right: `D4`/`D5` |
| 2 | **HC-SR501 PIR Motion Sensor** | Left & Right passive infrared motion | Left: `D6`, Right: `D7` |
| 1 | **IR Sensor Module** | Close-range / touchless deterrent trigger | `A0` (per `PROTOCOL.md` / hardware spec) |

## 3. Deterrent Actuators & Switching

| Qty | Component | Role | Channel / Pin |
|---:|---|---|---|
| 1 | **4-Channel 5V Active-LOW Relay Module** | Switches high-current 5V deterrent loads | `D8`–`D11` (`CH1`–`CH4`) |
| 1 | **Ultrasonic Repeller** | High-frequency acoustic pest deterrent | Relay `CH1` (`D8`) |
| 1 | **LED Strobe Light** | Visual flash deterrent (especially at night) | Relay `CH2` (`D9`) |
| 1 | **5V DC Water Pump** | Physical spray deterrent | Relay `CH3` (`D10`) |
| 1 | **1N4007 Flyback Diode** | Protects relay/rail from pump inductive kickback | Across `CH3` pump terminals (cathode to +5V) |
| 1 | **Active Buzzer** | Audible alarm deterrent | Relay `CH4` (`D11`) |
| 1 | **Servo Motor (SG90 / MG90S)** | Flag wave & pump nozzle sweep (`90°` home) | `A3` (PWM) |

## 4. Power & Protection

| Qty | Component | Role | Notes |
|---:|---|---|---|
| 1 | **5V Power Bank** | Dedicated external 5V actuator rail | Powers relay loads, pump, and servo independently of Uno USB |
| 1 | **1000µF Electrolytic Capacitor** | Decouples 5V actuator rail against pump/servo current spikes | Placed across external +5V and GND rail |
| 1 set | **Breadboard & Jumper Wires** | Interconnects and common ground | Single Uno `GND` wire tied to external 5V rail `GND` |
