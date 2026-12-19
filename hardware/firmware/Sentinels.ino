/* ============================================================================
   Sentinels of the Field — Merged Full Arduino Uno R3 Firmware
   ----------------------------------------------------------------------------
   Board      : Arduino Uno R3 (ATmega328P)
   Baud Rate  : 115200 baud, 8N1, ASCII lines ending \n (\r ignored)
   Boot Line  : READY,SENTINELS,UNO

   Pin Map (Fixed):
     D0 (RX), D1 (TX) : USB Serial (do not attach sensors)
     D2               : HC-SR04 Left TRIG (OUTPUT)
     D3               : HC-SR04 Left ECHO (INPUT)
     D4               : HC-SR04 Right TRIG (OUTPUT)
     D5               : HC-SR04 Right ECHO (INPUT)
     D6               : PIR Left OUT (INPUT_PULLUP; HIGH = motion)
     D7               : PIR Right OUT (INPUT_PULLUP; HIGH = motion)
     D8               : Relay IN1 — CH1 Buzzer (OUTPUT, active LOW)
     D9               : Relay IN2 — CH2 Water pump (OUTPUT, active LOW)
     D10              : Relay IN3 — CH3 LED strobe (OUTPUT, active LOW)
     D11              : Relay IN4 — CH4 Repeller (OUTPUT, active LOW)
     D13              : Built-in LED heartbeat (OUTPUT)
     A0               : IR Module OUT (INPUT_PULLUP, active LOW by default)
     A1               : Optional TEST button (INPUT_PULLUP, active LOW)
     A3               : Servo signal — flag / nozzle (Servo.h, home = 90 deg)

   Relay Channel Map (Canonical, Active LOW):
     CH1 (0x01) : D8  / IN1 — Buzzer
     CH2 (0x02) : D9  / IN2 — Water pump (+ 1N4007 flyback diode)
     CH3 (0x04) : D10 / IN3 — LED strobe (+ 220-330 ohm if bare LED)
     CH4 (0x08) : D11 / IN4 — Ultrasonic repeller (future)
   ============================================================================ */

#include <Servo.h>

// --- Pin Definitions (Fixed) ---
const uint8_t PIN_TRIG_L = 2;
const uint8_t PIN_ECHO_L = 3;
const uint8_t PIN_TRIG_R = 4;
const uint8_t PIN_ECHO_R = 5;
const uint8_t PIN_PIR_L  = 6;
const uint8_t PIN_PIR_R  = 7;

const uint8_t RELAY_PINS[4] = { 8, 9, 10, 11 }; // CH1..CH4 (Active LOW)
const uint8_t PIN_HB     = LED_BUILTIN;         // D13
const uint8_t PIN_IR     = A0;
const uint8_t PIN_BTN    = A1;
const uint8_t PIN_SERVO  = A3;

// --- Tunable Constants (Exact Spec Values) ---
const uint32_t SEQ_MS             = 6000;  // sequence ON duration
const uint32_t COOLDOWN_MS        = 3000;  // rest after DONE,SEQ
const uint32_t MOTION_INTERVAL_MS = 2000;  // min time between MOTION events
const uint16_t DIST_TRIGGER_CM    = 200;   // ultrasonic presence threshold
const uint32_t TEST_STEP_MS       = 800;   // per-relay test pulse
const uint32_t TELEMETRY_MS       = 1000;  // SENSORS period while streaming
const uint32_t IR_DEBOUNCE_MS     = 500;   // input-only IR/DETECTED debounce (informational)
const uint32_t SCARE_DEBOUNCE_MS  = 1000;  // min time between local IR SCARE fires
const uint32_t PIR_WARMUP_MS      = 0;     // set to 30000 if PIRs false-trigger at boot
const bool     IR_ACTIVE_LOW      = true;  // flip to false if IR module is active HIGH
const int      SERVO_MIN = 0, SERVO_MAX = 180, SERVO_HOME = 90;

// --- Channel Bit Masks ---
const uint8_t CH1      = 0x01; // buzzer
const uint8_t CH2      = 0x02; // pump
const uint8_t CH3      = 0x04; // LED
const uint8_t CH4      = 0x08; // repeller
const uint8_t MASK_ALL = 0x0F;

// --- State Machine ---
enum SystemState : uint8_t { IDLE = 0, RUNNING = 1, COOLDOWN = 2, TESTING = 3 };
SystemState state = IDLE;

Servo servo;

// --- Runtime State ---
bool streamOn = true;
uint8_t lastSeq = 0;

uint32_t seqStart = 0;
uint8_t activeMask = 0;
uint32_t cooldownEnd = 0;
uint32_t testStart = 0;
int8_t lastTestStep = -1;

// Sensor state
bool pirL = false, pirR = false;
int distL = -1, distR = -1;
bool irHit = false, irPrev = false;
bool btnPrev = true; // INPUT_PULLUP: HIGH = not pressed

// Timers
uint32_t lastTelemetry = 0;
uint32_t lastMotion    = 0;
uint32_t lastScare     = 0;
uint32_t lastTestBtn   = 0;
uint32_t lastHb        = 0;
bool hbLevel           = false;

// Serial command buffer (48+ bytes, low RAM)
const uint8_t CMD_BUF_SIZE = 52;
char cmdBuf[CMD_BUF_SIZE];
uint8_t cmdLen = 0;

// --- Relay Helpers ---
void allRelaysOff() {
  for (uint8_t i = 0; i < 4; i++) {
    digitalWrite(RELAY_PINS[i], HIGH);
  }
}

void applyMask(uint8_t mask) {
  for (uint8_t i = 0; i < 4; i++) {
    bool on = (mask & (1 << i)) != 0;
    digitalWrite(RELAY_PINS[i], on ? LOW : HIGH);
  }
}

void printMask(uint8_t mask) {
  bool first = true;
  for (uint8_t i = 0; i < 4; i++) {
    if (mask & (1 << i)) {
      if (!first) Serial.print(',');
      Serial.print((uint8_t)(i + 1));
      first = false;
    }
  }
  if (first) Serial.print('-');
  Serial.println();
}

// --- Servo Triangular Sweep ---
int tri(uint32_t p, uint32_t period) {
  if (period == 0) return SERVO_HOME;
  uint32_t phase = p % period;
  uint32_t half = period / 2;
  if (phase < half) {
    return (int)map((long)phase, 0, (long)half, SERVO_MIN, SERVO_MAX);
  }
  return (int)map((long)(phase - half), 0, (long)(period - half), SERVO_MAX, SERVO_MIN);
}

// --- Sensor Helpers ---
int readDistanceCM(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);
  delayMicroseconds(2);
  digitalWrite(trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, 30000UL);
  if (us == 0) return -1;
  return (int)(us * 0.0343f / 2.0f);
}

void sampleUltrasonicPair() {
  distL = readDistanceCM(PIN_TRIG_L, PIN_ECHO_L);
  delay(15); // ~15 ms gap to avoid cross-talk
  distR = readDistanceCM(PIN_TRIG_R, PIN_ECHO_R);
}

void pollFastSensors() {
  pirL = (digitalRead(PIN_PIR_L) == HIGH);
  pirR = (digitalRead(PIN_PIR_R) == HIGH);
  irHit = IR_ACTIVE_LOW ? (digitalRead(PIN_IR) == LOW) : (digitalRead(PIN_IR) == HIGH);
}

// --- Sequence / Test Starters ---
void startSequence(uint8_t mask) {
  activeMask = mask;
  lastSeq = mask;
  applyMask(mask);
  seqStart = millis();
  state = RUNNING;
}

void startTest() {
  allRelaysOff();
  servo.write(SERVO_HOME);
  testStart = millis();
  lastTestStep = -1;
  state = TESTING;
}

void stopAll() {
  allRelaysOff();
  servo.write(SERVO_HOME);
  state = IDLE;
  Serial.println(F("ACK,STOP"));
}

const char* stateName(SystemState st) {
  switch (st) {
    case IDLE:     return "IDLE";
    case RUNNING:  return "RUNNING";
    case COOLDOWN: return "COOLDOWN";
    case TESTING:  return "TESTING";
  }
  return "IDLE";
}

void printStatus() {
  pollFastSensors();
  if (state == IDLE) {
    sampleUltrasonicPair();
  }
  Serial.print(F("STATUS,"));
  Serial.print(stateName(state));
  Serial.print(F(",PIR_L="));  Serial.print(pirL ? 1 : 0);
  Serial.print(F(",PIR_R="));  Serial.print(pirR ? 1 : 0);
  Serial.print(F(",DIST_L=")); Serial.print(distL);
  Serial.print(F(",DIST_R=")); Serial.print(distR);
  Serial.print(F(",SEQ="));
  printMask(lastSeq);
}

void printSensorsLine() {
  Serial.print(F("SENSORS,PIR_L=")); Serial.print(pirL ? 1 : 0);
  Serial.print(F(",PIR_R="));        Serial.print(pirR ? 1 : 0);
  Serial.print(F(",DIST_L="));       Serial.print(distL);
  Serial.print(F(",DIST_R="));       Serial.print(distR);
  Serial.print(F(",IR="));           Serial.println(irHit ? 1 : 0);
}

// --- Serial Command Processor ---
uint8_t parseChannelMask(const char* arg) {
  // Trim leading spaces
  while (*arg == ' ' || *arg == '\t') arg++;
  if (strncmp(arg, "ALL", 3) == 0) {
    // Ensure "ALL" isn't followed by extra non-space junk
    char next = arg[3];
    if (next == '\0' || next == ' ' || next == '\t') {
      return MASK_ALL;
    }
  }
  uint8_t mask = 0;
  for (const char* p = arg; *p != '\0'; p++) {
    if (*p >= '1' && *p <= '4') {
      mask |= (uint8_t)(1 << (*p - '1'));
    }
  }
  return mask;
}

void processCommand(char* raw) {
  // Trim leading whitespace
  while (*raw == ' ' || *raw == '\t') raw++;
  // Trim trailing whitespace
  size_t n = strlen(raw);
  while (n > 0 && (raw[n - 1] == ' ' || raw[n - 1] == '\t')) {
    raw[--n] = '\0';
  }
  if (n == 0) return;

  // Uppercase in place
  for (size_t i = 0; i < n; i++) {
    if (raw[i] >= 'a' && raw[i] <= 'z') {
      raw[i] = (char)(raw[i] - 'a' + 'A');
    }
  }

  if (strcmp(raw, "PING") == 0) {
    Serial.println(F("PONG"));
  } else if (strcmp(raw, "STATUS?") == 0) {
    printStatus();
  } else if (strcmp(raw, "STREAM:ON") == 0) {
    streamOn = true;
    Serial.println(F("ACK,STREAM,ON"));
  } else if (strcmp(raw, "STREAM:OFF") == 0) {
    streamOn = false;
    Serial.println(F("ACK,STREAM,OFF"));
  } else if (strcmp(raw, "STOP") == 0) {
    stopAll();
  } else if (strcmp(raw, "TEST") == 0) {
    if (state == RUNNING || state == TESTING) {
      Serial.println(F("ERR,BUSY"));
      return;
    }
    Serial.println(F("ACK,TEST"));
    startTest();
  } else if (strncmp(raw, "SEQ:", 4) == 0) {
    uint8_t mask = parseChannelMask(raw + 4);
    if (mask == 0) {
      Serial.println(F("ERR,EMPTY_SEQ"));
      return;
    }
    if (state == RUNNING || state == TESTING) {
      Serial.println(F("ERR,BUSY"));
      return;
    }
    Serial.print(F("ACK,SEQ,"));
    printMask(mask);
    startSequence(mask);
  } else {
    Serial.print(F("ERR,UNKNOWN,"));
    Serial.println(raw);
  }
}

void handleSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r' || c == '\n') {
      if (cmdLen > 0) {
        cmdBuf[cmdLen] = '\0';
        processCommand(cmdBuf);
        cmdLen = 0;
      }
    } else if (cmdLen < CMD_BUF_SIZE - 1) {
      cmdBuf[cmdLen++] = c;
    }
  }
}

// --- State Machine Update ---
void updateStateMachine() {
  uint32_t now = millis();

  if (state == RUNNING) {
    uint32_t t = now - seqStart;
    if (t >= SEQ_MS) {
      allRelaysOff();
      servo.write(SERVO_HOME);
      state = COOLDOWN;
      cooldownEnd = now + COOLDOWN_MS;
      Serial.println(F("DONE,SEQ"));
      return;
    }

    // Servo choreography: CH2 (pump) sweeps 1-3 s; otherwise flag wave 0-2 s
    if ((activeMask & CH2) && t >= 1000 && t < 3000) {
      servo.write(tri(t - 1000, 2000));
    } else if (t < 2000) {
      servo.write(tri(t, 1000));
    } else {
      servo.write(SERVO_HOME);
    }
  } else if (state == COOLDOWN) {
    if ((int32_t)(now - cooldownEnd) >= 0) {
      state = IDLE;
    }
  } else if (state == TESTING) {
    uint32_t t = now - testStart;
    uint32_t totalTestMs = 4UL * TEST_STEP_MS + 2000UL;
    if (t >= totalTestMs) {
      allRelaysOff();
      servo.write(SERVO_HOME);
      state = IDLE;
      Serial.println(F("TEST,DONE"));
      return;
    }

    uint8_t step = (uint8_t)(t / TEST_STEP_MS);
    if (step < 4) {
      if ((int8_t)step != lastTestStep) {
        lastTestStep = (int8_t)step;
        applyMask((uint8_t)(1 << step));
        servo.write(SERVO_HOME);
      }
    } else {
      if (lastTestStep != 4) {
        lastTestStep = 4;
        allRelaysOff();
      }
      servo.write(tri(t - 4UL * TEST_STEP_MS, 2000));
    }
  }
}

// --- Sensors, IR SCARE, Optional A1 Button, MOTION & SENSORS ---
void updateSensorsAndEvents() {
  uint32_t now = millis();
  pollFastSensors();

  if (state == IDLE) {
    sampleUltrasonicPair();
  }

  // Optional A1 TEST button (active LOW, high -> low edge while IDLE)
  bool btnHigh = (digitalRead(PIN_BTN) == HIGH);
  if (btnPrev && !btnHigh && state == IDLE && (now - lastTestBtn > 500)) {
    lastTestBtn = now;
    Serial.println(F("TEST,START"));
    startTest();
  }
  btnPrev = btnHigh;

  // IR "SCARE" local trigger (rising edge of irHit while IDLE)
  if (!irPrev && irHit) {
    if (state == IDLE && (now - lastScare >= SCARE_DEBOUNCE_MS)) {
      lastScare = now;
      uint8_t mask = (lastSeq != 0) ? lastSeq : MASK_ALL;
      Serial.print(F("SCARE,FIRED,"));
      printMask(mask);
      startSequence(mask);
    }
  }
  irPrev = irHit;

  // MOTION event (while IDLE, max once per 2000 ms)
  if (state == IDLE && now >= PIR_WARMUP_MS && (now - lastMotion >= MOTION_INTERVAL_MS)) {
    bool sonL = (distL > 0 && distL < (int)DIST_TRIGGER_CM);
    bool sonR = (distR > 0 && distR < (int)DIST_TRIGGER_CM);
    if (pirL || pirR || sonL || sonR) {
      lastMotion = now;
      Serial.print(F("MOTION,PIR_L=")); Serial.print(pirL ? 1 : 0);
      Serial.print(F(",PIR_R="));       Serial.print(pirR ? 1 : 0);
      Serial.print(F(",DIST_L="));      Serial.print(distL);
      Serial.print(F(",DIST_R="));      Serial.println(distR);
    }
  }

  // SENSORS 1 Hz telemetry (every state while streamOn is true)
  if (streamOn && (now - lastTelemetry >= TELEMETRY_MS)) {
    lastTelemetry = now;
    printSensorsLine();
  }
}

// --- Heartbeat on D13 ---
void updateHeartbeat() {
  uint32_t now = millis();
  uint32_t period = (state == RUNNING || state == TESTING) ? 100 : 500;
  if (now - lastHb >= period) {
    lastHb = now;
    hbLevel = !hbLevel;
    digitalWrite(PIN_HB, hbLevel ? HIGH : LOW);
  }
}

// --- setup() — Exact Spec Order ---
void setup() {
  // 1. Boot-safe relay initialization: HIGH before OUTPUT
  for (uint8_t i = 0; i < 4; i++) {
    digitalWrite(RELAY_PINS[i], HIGH);
    pinMode(RELAY_PINS[i], OUTPUT);
  }

  // 2. Sensor & button pins
  pinMode(PIN_TRIG_L, OUTPUT);
  pinMode(PIN_TRIG_R, OUTPUT);
  pinMode(PIN_ECHO_L, INPUT);
  pinMode(PIN_ECHO_R, INPUT);
  pinMode(PIN_PIR_L,  INPUT_PULLUP);
  pinMode(PIN_PIR_R,  INPUT_PULLUP);
  pinMode(PIN_IR,     INPUT_PULLUP);
  pinMode(PIN_BTN,    INPUT_PULLUP);

  // 3. Built-in LED heartbeat
  pinMode(PIN_HB, OUTPUT);

  // 4. Servo home
  servo.attach(PIN_SERVO);
  servo.write(SERVO_HOME);

  // 5. Serial
  Serial.begin(115200);

  // 6. Boot line
  Serial.println(F("READY,SENTINELS,UNO"));

  // 7. Initial state
  streamOn = true;
  pollFastSensors();
  irPrev = irHit;
  btnPrev = (digitalRead(PIN_BTN) == HIGH);

  uint32_t now = millis();
  lastTelemetry = now;
  lastMotion = 0;
  lastScare = 0;
  lastTestBtn = 0;
  lastHb = now;
}

// --- Non-Blocking Main Loop ---
void loop() {
  handleSerial();
  updateStateMachine();
  updateSensorsAndEvents();
  updateHeartbeat();
}
