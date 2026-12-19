# Bill of Materials (BOM) — Sentinels of the Field

This list covers the microcontroller, perimeter sensors, deterrent actuators, and power protection components used in the hardware prototype.

## 1. Controller & Compute

| Qty | Component | Role | Notes |
|---:|---|---|---|
| 1 | **Arduino Uno R3** | Field sensor & actuator controller | Powered via host laptop USB-B cable only (`115200` baud, 8N1) |
| 1 | **Host Laptop + Webcam** | Offline AI & Web Serial host | Runs `src/` PWA in Chrome/Edge; no internet required |

## 2. Perimeter Sensors

| Qty | Component | Role | Pin Mapping |
|---:|---|---|---|
| 2 | **HC-SR04 Ultrasonic Sensor** | Left & Right distance ranging | Left: `D2`/`D3`, Right: `D4`/`D5` |
| 2 | **HC-SR501 PIR Motion Sensor** | Left & Right passive infrared motion | Left: `D6`, Right: `D7` (`INPUT_PULLUP`, HIGH = motion) |
| 1 | **IR Obstacle / Proximity Module** | Close-range / touchless deterrent trigger | `A0` (`INPUT_PULLUP`, active LOW) |

## 3. Deterrent Actuators & Switching

| Qty | Component | Role | Channel / Pin |
|---:|---|---|---|
| 1 | **4-Channel 5V Active-LOW Relay Module** | Switches high-current 5V deterrent loads | `D8`–`D11` (`CH1`–`CH4`), `JD-VCC` jumper **ON** (Songle SRD-05VDC-SL-C or equivalent) |
| 1 | **Active Buzzer** | Audible alarm deterrent | Relay `CH1` / `K1` (`D8` / `IN1`) |
| 1 | **5V DC Water Pump** | Physical spray deterrent | Relay `CH2` / `K2` (`D9` / `IN2`) |
| 1 | **1N4007 Flyback Diode** | Protects relay/rail from pump inductive kickback | Across `CH2` pump wires (stripe/cathode to pump `+` / `NO2`, other end to pump `−` / `GND`) |
| 1 | **LED Strobe** | Visual flash deterrent | Relay `CH3` / `K3` (`D10` / `IN3`; `220–330 Ω` series resistor if bare LED) |
| 1 | **Ultrasonic Repeller** *(future)* | High-frequency acoustic pest deterrent | Relay `CH4` / `K4` (`D11` / `IN4`, reserve) |
| 1 | **Hobby Servo** *(not connected yet)* | Flag wave & pump nozzle sweep (`90°` home) | `A3` (PWM) |

## 4. Power & Protection

| Qty | Component | Role | Notes |
|---:|---|---|---|
| 1 | **5V Power Bank** | Dedicated external `+5V` / `GND` actuator & sensor rail | Feeds all sensors, relay board, and servo (`4.9–5.1 V`) |
| 1 | **470µF Electrolytic Capacitor** | Decouples `+5V` rail near servo against current spikes | `+` leg to `+5V` rail, stripe (`−`) leg to `GND` rail |
| 1 | **100 Ω / 1 W Keep-Alive Resistor** *(optional)* | Prevents power bank auto-shutoff at low load | Across `+5V` and `GND` rails if needed |
| 1 set | **Breadboard & Jumper Wires** | Interconnects and common ground | **Exactly one** Uno `GND` wire to `GND` rail; Uno `5V` pin left **empty** |
