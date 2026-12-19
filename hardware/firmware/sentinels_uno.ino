/* ============================================================================
   Sentinels of the Field — Unified Arduino Uno R3 Firmware (Input + Output)
   ----------------------------------------------------------------------------
   Hardware Pin Map (Rev 2.0):
     D0/D1  : USB Serial (115200 baud, \n terminated)
     D2/D3  : HC-SR04 A (Left Ultrasonic)  — TRIG=D2, ECHO=D3
     D4/D5  : HC-SR04 B (Right Ultrasonic) — TRIG=D4, ECHO=D5
     D6     : PIR Sensor A (Left Motion, INPUT_PULLUP)
     D7     : PIR Sensor B (Right Motion, INPUT_PULLUP)
     D8     : Relay CH1 — Ultrasonic Repeller (Active LOW)
     D9     : Relay CH2 — LED Strobe Light    (Active LOW)
     D10    : Relay CH3 — Water Pump 5V DC    (Active LOW, 1N4007 flyback!)
     D11    : Relay CH4 — Active Buzzer       (Active LOW)
     D13    : On-board Status LED (Heartbeat)
     A0     : SCARE Button (Red Pushbutton, INPUT_PULLUP -> GND)
     A1     : TEST Button  (Green Pushbutton, INPUT_PULLUP -> GND)
     A2     : Optional IR Touchless Sensor (INPUT_PULLUP, active LOW)
     A3     : Servo 1 — Flag + Nozzle Rotator (PWM)

   Serial Commands Accepted (Host -> Uno, case-insensitive):
     PING                       -> replies PONG
     STATUS?                    -> replies STATUS,PIR_L=...,PIR_R=...,DIST_L=...,DIST_R=...,IR=...
     STREAM:ON / STREAM:OFF     -> replies ACK,STREAM,ON / ACK,STREAM,OFF
     STOP                       -> all relays OFF, servo home, replies ACK,STOP
     SCARE,<seq>  or  SEQ:<seq> -> e.g. SCARE,1,3,4 or SCARE,ALL (timed safe run + servo)
     CMD,DEV,<1-4>,<ON|OFF>     -> direct relay control (also accepts DEV <id> ON|OFF)
     CMD,SERVO,<WAVE|SWEEP|HOME|0-180>
     CMD,TEST                   -> sequential actuator health check
   ============================================================================ */

#include <Servo.h>

// --- Pin Definitions ---
const uint8_t PIN_TRIG_L = 2;
const uint8_t PIN_ECHO_L = 3;
const uint8_t PIN_TRIG_R = 4;
const uint8_t PIN_ECHO_R = 5;
const uint8_t PIN_PIR_L  = 6;
const uint8_t PIN_PIR_R  = 7;

const uint8_t RELAY_PINS[4] = { 8, 9, 10, 11 }; // CH1..CH4 (Active LOW)
const uint8_t PIN_LED    = 13;
const uint8_t PIN_SCARE  = A0;
const uint8_t PIN_TEST   = A1;
const uint8_t PIN_IR     = A2;
const uint8_t PIN_SERVO  = A3;

// --- Active-LOW Relay Logic ---
const uint8_t RELAY_ON  = LOW;
const uint8_t RELAY_OFF = HIGH;

// --- Timing Constants ---
const unsigned long TELEMETRY_MS       = 1000;
const unsigned long MOTION_COOLDOWN_MS = 2000;
const unsigned long IR_COOLDOWN_MS     = 500;
const unsigned long HB_INTERVAL_MS     = 5000;
const unsigned long WATCHDOG_MAX_ON_MS = 25000; // Safety auto-shutoff
const unsigned long SCARE_DEFAULT_MS   = 5000;
const int DIST_TRIGGER_CM              = 200;

Servo flagServo;

// --- State ---
bool streamEnabled = true;
bool relayState[4] = { false, false, false, false };
unsigned long relayOnSince[4] = { 0, 0, 0, 0 };
unsigned long autoStopAt = 0;

// Servo non-blocking choreography
enum ServoMode { SERVO_IDLE, SERVO_WAVE, SERVO_SWEEP };
ServoMode servoMode = SERVO_IDLE;
unsigned long servoStepAt = 0;
unsigned long servoStartAfter = 0;
int servoPos = 90;
int servoDir = 1;
uint8_t waveCount = 0;

// Sensor tracking
int pirL = 0, pirR = 0, distL = -1, distR = -1, irVal = 0;
bool prevMotionActive = false;
bool prevIrActive = false;
unsigned long lastTelemetryMs = 0;
unsigned long lastMotionMs = 0;
unsigned long lastIrMs = 0;
unsigned long lastHbMs = 0;
unsigned long lastBtnMs = 0;

String rxBuf = "";

// --- Relay Helpers ---
void setRelay(uint8_t idx, bool on) {
  if (idx >= 4) return;
  relayState[idx] = on;
  digitalWrite(RELAY_PINS[idx], on ? RELAY_ON : RELAY_OFF);
  if (on) relayOnSince[idx] = millis();
}

void allOutputsOff() {
  for (uint8_t i = 0; i < 4; i++) setRelay(i, false);
  autoStopAt = 0;
  servoMode = SERVO_IDLE;
  servoPos = 90;
  flagServo.write(90);
}

// --- Ultrasonic Helper ---
int readUltrasonicCm(uint8_t trigPin, uint8_t echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  unsigned long dur = pulseIn(echoPin, HIGH, 24000UL); // ~400 cm timeout
  if (dur == 0) return -1;
  return (int)(dur / 58UL);
}

void printSensorFields(const char* prefix) {
  Serial.print(prefix);
  Serial.print(F(",PIR_L="));  Serial.print(pirL);
  Serial.print(F(",PIR_R="));  Serial.print(pirR);
  Serial.print(F(",DIST_L=")); Serial.print(distL);
  Serial.print(F(",DIST_R=")); Serial.print(distR);
  Serial.print(F(",IR="));     Serial.println(irVal);
}

// --- Health Check (TEST Button / CMD,TEST) ---
void runHealthTest() {
  Serial.println(F("ACK,TEST,START"));
  allOutputsOff();
  for (uint8_t i = 0; i < 4; i++) {
    setRelay(i, true);
    delay(650);
    setRelay(i, false);
    delay(200);
  }
  flagServo.write(20);  delay(350);
  flagServo.write(160); delay(350);
  flagServo.write(90);
  Serial.println(F("ACK,TEST,DONE"));
}

// --- Trigger Deterrent Sequence (e.g. "1,3,4" or "ALL") ---
void runSequence(String seq) {
  seq.trim();
  seq.toUpperCase();
  allOutputsOff();
  bool any = false;
  bool pumpOn = false;

  if (seq == "ALL") {
    for (uint8_t i = 0; i < 4; i++) setRelay(i, true);
    any = true;
    pumpOn = true;
  } else {
    for (uint8_t i = 0; i < seq.length(); i++) {
      char ch = seq.charAt(i);
      if (ch >= '1' && ch <= '4') {
        uint8_t idx = (uint8_t)(ch - '1');
        setRelay(idx, true);
        any = true;
        if (idx == 2) pumpOn = true; // CH3 = Water Pump
      }
    }
  }

  if (any) {
    unsigned long now = millis();
    autoStopAt = now + SCARE_DEFAULT_MS;
    if (pumpOn) {
      // Architecture spec: rotate nozzle 0<->180 +1s after Pump starts
      servoMode = SERVO_SWEEP;
      servoStartAfter = now + 1000;
      servoPos = 90;
      servoDir = 1;
    } else {
      // Step 1: Wave flag for deterrence
      servoMode = SERVO_WAVE;
      servoStartAfter = now;
      waveCount = 0;
    }
    Serial.print(F("ACK,SCARE,"));
    Serial.println(seq);
  }
}

// --- Parse Incoming Serial Commands ---
void handleCommand(String raw) {
  raw.trim();
  if (raw.length() == 0) return;

  String cmd = raw;
  cmd.toUpperCase();

  if (cmd == "PING") {
    Serial.println(F("PONG"));
    return;
  }
  if (cmd == "STATUS?") {
    printSensorFields("STATUS");
    return;
  }
  if (cmd == "STREAM:ON") {
    streamEnabled = true;
    Serial.println(F("ACK,STREAM,ON"));
    return;
  }
  if (cmd == "STREAM:OFF") {
    streamEnabled = false;
    Serial.println(F("ACK,STREAM,OFF"));
    return;
  }
  if (cmd == "STOP") {
    allOutputsOff();
    Serial.println(F("ACK,STOP"));
    return;
  }
  if (cmd == "CMD,TEST") {
    runHealthTest();
    return;
  }
  if (cmd.startsWith("SCARE,")) {
    runSequence(cmd.substring(6));
    return;
  }
  if (cmd.startsWith("SEQ:")) {
    runSequence(cmd.substring(4));
    return;
  }
  // Unified direct relay command: CMD,DEV,<1-4>,<ON|OFF>
  if (cmd.startsWith("CMD,DEV,")) {
    int c1 = cmd.indexOf(',', 8);
    if (c1 > 8) {
      int id = cmd.substring(8, c1).toInt();
      String st = cmd.substring(c1 + 1);
      if (id >= 1 && id <= 4) {
        bool turnOn = (st == "ON" || st == "1");
        setRelay((uint8_t)(id - 1), turnOn);
        autoStopAt = 0; // Managed by host pulse or watchdog
        Serial.print(F("ACK,DEV,")); Serial.print(id); Serial.print(','); Serial.println(turnOn ? F("ON") : F("OFF"));
        return;
      }
    }
  }
  // Legacy lite compatibility: DEV <1-4> <ON|OFF>
  if (cmd.startsWith("DEV ")) {
    int sp = cmd.indexOf(' ', 4);
    if (sp > 4) {
      int id = cmd.substring(4, sp).toInt();
      String st = cmd.substring(sp + 1);
      if (id >= 1 && id <= 4) {
        bool turnOn = (st == "ON" || st == "1");
        setRelay((uint8_t)(id - 1), turnOn);
        Serial.print(F("ACK,DEV,")); Serial.print(id); Serial.print(','); Serial.println(turnOn ? F("ON") : F("OFF"));
        return;
      }
    }
  }
  // Servo command: CMD,SERVO,<WAVE|SWEEP|HOME|angle>
  if (cmd.startsWith("CMD,SERVO,")) {
    String arg = cmd.substring(10);
    if (arg == "HOME") {
      servoMode = SERVO_IDLE;
      servoPos = 90;
      flagServo.write(90);
    } else if (arg == "WAVE") {
      servoMode = SERVO_WAVE;
      servoStartAfter = millis();
      waveCount = 0;
    } else if (arg == "SWEEP") {
      servoMode = SERVO_SWEEP;
      servoStartAfter = millis();
      servoPos = 90;
      servoDir = 1;
    } else {
      int ang = constrain(arg.toInt(), 0, 180);
      servoMode = SERVO_IDLE;
      servoPos = ang;
      flagServo.write(ang);
    }
    Serial.print(F("ACK,SERVO,")); Serial.println(arg);
    return;
  }

  Serial.print(F("ERR,UNKNOWN,"));
  Serial.println(raw);
}

void updateServo(unsigned long now) {
  if (servoMode == SERVO_IDLE || now < servoStartAfter) return;

  if (servoMode == SERVO_WAVE && now >= servoStepAt) {
    servoStepAt = now + 260;
    servoPos = (waveCount % 2 == 0) ? 45 : 135;
    flagServo.write(servoPos);
    waveCount++;
    if (waveCount >= 8) {
      flagServo.write(90);
      servoMode = SERVO_IDLE;
    }
  } else if (servoMode == SERVO_SWEEP && now >= servoStepAt) {
    servoStepAt = now + 25;
    servoPos += servoDir * 4;
    if (servoPos >= 175) { servoPos = 175; servoDir = -1; }
    if (servoPos <= 5)   { servoPos = 5;   servoDir = 1;  }
    flagServo.write(servoPos);
  }
}

void setup() {
  // CRITICAL: Active-LOW relay boot safety — drive HIGH BEFORE pinMode OUTPUT
  for (uint8_t i = 0; i < 4; i++) {
    digitalWrite(RELAY_PINS[i], RELAY_OFF);
    pinMode(RELAY_PINS[i], OUTPUT);
  }

  pinMode(PIN_TRIG_L, OUTPUT);
  pinMode(PIN_ECHO_L, INPUT);
  pinMode(PIN_TRIG_R, OUTPUT);
  pinMode(PIN_ECHO_R, INPUT);

  pinMode(PIN_PIR_L, INPUT_PULLUP);
  pinMode(PIN_PIR_R, INPUT_PULLUP);
  pinMode(PIN_SCARE, INPUT_PULLUP);
  pinMode(PIN_TEST,  INPUT_PULLUP);
  pinMode(PIN_IR,    INPUT_PULLUP);
  pinMode(PIN_LED,   OUTPUT);

  flagServo.attach(PIN_SERVO);
  flagServo.write(90);

  Serial.begin(115200);
  delay(200);
  Serial.println(F("READY,SENSORS,UNO"));
}

void loop() {
  unsigned long now = millis();

  // 1. Read incoming serial lines
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n') {
      handleCommand(rxBuf);
      rxBuf = "";
    } else if (c != '\r') {
      if (rxBuf.length() < 96) rxBuf += c;
    }
  }

  // 2. Physical Buttons (SCARE on A0, TEST on A1)
  if (now - lastBtnMs > 400) {
    if (digitalRead(PIN_SCARE) == LOW) {
      lastBtnMs = now;
      Serial.println(F("BTN,SCARE"));
      runSequence("1,2,4");
    } else if (digitalRead(PIN_TEST) == LOW) {
      lastBtnMs = now;
      Serial.println(F("BTN,TEST"));
      runHealthTest();
    }
  }

  // 3. Read Sensors (PIR A/B, HC-SR04 A/B, Optional IR)
  pirL  = (digitalRead(PIN_PIR_L) == HIGH) ? 1 : 0;
  pirR  = (digitalRead(PIN_PIR_R) == HIGH) ? 1 : 0;
  distL = readUltrasonicCm(PIN_TRIG_L, PIN_ECHO_L);
  distR = readUltrasonicCm(PIN_TRIG_R, PIN_ECHO_R);
  irVal = (digitalRead(PIN_IR) == LOW) ? 1 : 0;

  // IR edge event (max once per 500ms)
  if (irVal && !prevIrActive && (now - lastIrMs >= IR_COOLDOWN_MS)) {
    lastIrMs = now;
    Serial.println(F("IR,DETECTED"));
  }
  prevIrActive = (irVal == 1);

  // Motion event (max once per 2s, no repeat while persisting)
  bool distAlert = (distL > 0 && distL < DIST_TRIGGER_CM) || (distR > 0 && distR < DIST_TRIGGER_CM);
  bool motionNow = (pirL == 1) || (pirR == 1) || distAlert;
  if (motionNow && !prevMotionActive && (now - lastMotionMs >= MOTION_COOLDOWN_MS)) {
    lastMotionMs = now;
    Serial.print(F("MOTION,PIR_L="));  Serial.print(pirL);
    Serial.print(F(",PIR_R="));        Serial.print(pirR);
    Serial.print(F(",DIST_L="));       Serial.print(distL);
    Serial.print(F(",DIST_R="));       Serial.println(distR);
  }
  prevMotionActive = motionNow;

  // 4. Periodic Telemetry (1s)
  if (streamEnabled && (now - lastTelemetryMs >= TELEMETRY_MS)) {
    lastTelemetryMs = now;
    printSensorFields("SENSORS");
  }

  // 5. Heartbeat (5s + D13 LED blink)
  if (now - lastHbMs >= HB_INTERVAL_MS) {
    lastHbMs = now;
    digitalWrite(PIN_LED, !digitalRead(PIN_LED));
    Serial.print(F("HB,"));
    Serial.println(now);
  }

  // 6. Auto-stop & Safety Watchdog
  if (autoStopAt > 0 && now >= autoStopAt) {
    allOutputsOff();
  }
  for (uint8_t i = 0; i < 4; i++) {
    if (relayState[i] && (now - relayOnSince[i] >= WATCHDOG_MAX_ON_MS)) {
      setRelay(i, false);
      Serial.print(F("WATCHDOG,OFF,"));
      Serial.println(i + 1);
    }
  }

  // 7. Update Servo Choreography
  updateServo(now);
}
