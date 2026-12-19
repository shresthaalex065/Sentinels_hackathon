/* ============================================================================
   Sentinels of the Field — Output-Only Arduino Uno R3 Actuator Controller
   ----------------------------------------------------------------------------
   Architecture: Camera-Only Edge AI (Laptop) -> Web Serial -> Arduino Uno R3
   Board       : Arduino Uno R3 (ATmega328P)
   Baud Rate   : 115200 baud, 8N1, ASCII lines ending \n (\r ignored)
   Boot Line   : READY,SENTINELS,UNO

   Fixed Hardware Pin Map (Output-Only — NO sensor pins configured):
     D0 (RX), D1 (TX) : USB Serial
     D8               : Relay IN1 — CH1 Alarm Buzzer (OUTPUT, active LOW)
     D9               : Relay IN2 — CH2 Water Sprayer Pump + 1N4007 (OUTPUT, active LOW)
     D10              : Relay IN3 — CH3 LED Strobe Light (OUTPUT, active LOW)
     D11              : Relay IN4 — CH4 Ultrasonic Repeller reserve (OUTPUT, active LOW)
     D13              : Built-in LED Heartbeat (500 ms IDLE/COOLDOWN, 100 ms RUNNING/TESTING)
     A3               : Flag / Nozzle Servo (Servo.h, 0-180 deg, home = 90 deg)
   ============================================================================ */

#include <Servo.h>

// --- Fixed Output Pin Definitions (NO sensor pins configured) ---
const uint8_t RELAY_PINS[4] = { 8, 9, 10, 11 }; // CH1..CH4 (Active LOW)
const uint8_t PIN_HB        = LED_BUILTIN;      // D13
const uint8_t PIN_SERVO     = A3;

// --- Timing & Servo Constants ---
const uint32_t SEQ_MS        = 6000UL; // Fixed sequence ON duration
const uint32_t COOLDOWN_MS   = 3000UL; // Rest period after DONE,SEQ
const uint32_t TEST_STEP_MS  = 800UL;  // Per-relay test pulse
const uint32_t TEST_SERVO_MS = 2000UL; // Servo sweep duration in TEST
const uint32_t HB_SERIAL_MS  = 2000UL; // Serial HB,<millis> period in all states
const uint32_t SERVO_STEP_MS = 20UL;   // 50 Hz servo update cadence

const int SERVO_MIN  = 0;
const int SERVO_MAX  = 180;
const int SERVO_HOME = 90;

// --- Channel Bit Masks ---
const uint8_t CH2      = 0x02; // Water pump
const uint8_t MASK_ALL = 0x0F;

// --- State Machine ---
enum SystemState : uint8_t { IDLE = 0, RUNNING = 1, COOLDOWN = 2, TESTING = 3 };
SystemState state = IDLE;

Servo servo;

// --- Runtime State ---
uint8_t lastSeq      = 0;
uint8_t activeMask   = 0;
uint32_t seqStart    = 0;
uint32_t cooldownEnd = 0;
uint32_t testStart   = 0;
int8_t lastTestStep  = -1;

// Heartbeat & Servo update timers
uint32_t lastLedToggle = 0;
bool ledLevel          = false;
uint32_t lastSerialHb  = 0;
uint32_t lastServoTick = 0;
int lastServoAngle     = SERVO_HOME;

// Serial command buffer (48-byte payload + null terminator)
const uint8_t CMD_BUF_SIZE = 49;
char cmdBuf[CMD_BUF_SIZE];
uint8_t cmdLen = 0;
bool cmdOverflow = false;

// --- Relay & Servo Helpers ---
void allRelaysOff() {
  for (uint8_t i = 0; i < 4; i++) {
    digitalWrite(RELAY_PINS[i], HIGH); // Active LOW: HIGH = OFF
  }
}

void applyMask(uint8_t mask) {
  for (uint8_t i = 0; i < 4; i++) {
    bool on = (mask & (1 << i)) != 0;
    digitalWrite(RELAY_PINS[i], on ? LOW : HIGH);
  }
}

void writeServoSafe(int angle) {
  int clamped = constrain(angle, SERVO_MIN, SERVO_MAX);
  if (clamped != lastServoAngle) {
    servo.write(clamped);
    lastServoAngle = clamped;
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

// --- Triangular Sweep (0 -> 180 -> 0 over `period` ms) ---
int triSweep(uint32_t elapsed, uint32_t period) {
  if (period == 0) return SERVO_HOME;
  uint32_t phase = elapsed % period;
  uint32_t half = period / 2;
  if (phase < half) {
    return (int)map((long)phase, 0L, (long)half, SERVO_MIN, SERVO_MAX);
  }
  return (int)map((long)(phase - half), 0L, (long)(period - half), SERVO_MAX, SERVO_MIN);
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

// --- State Transitions ---
void startSequence(uint8_t mask) {
  activeMask = mask;
  lastSeq = mask;
  applyMask(mask);
  seqStart = millis();
  lastServoTick = 0;
  state = RUNNING;
}

void startTest() {
  allRelaysOff();
  writeServoSafe(SERVO_HOME);
  testStart = millis();
  lastTestStep = -1;
  lastServoTick = 0;
  state = TESTING;
}

void stopAll() {
  allRelaysOff();
  writeServoSafe(SERVO_HOME);
  activeMask = 0;
  state = IDLE;
  Serial.println(F("ACK,STOP"));
}

void printStatus() {
  Serial.print(F("STATUS,"));
  Serial.print(stateName(state));
  Serial.print(F(",SEQ="));
  printMask(lastSeq);
}

// --- Serial Command Parser ---
uint8_t parseChannelMask(const char* arg) {
  while (*arg == ' ' || *arg == '\t') arg++;
  if (strncmp(arg, "ALL", 3) == 0) {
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
  while (*raw == ' ' || *raw == '\t') raw++;
  size_t n = strlen(raw);
  while (n > 0 && (raw[n - 1] == ' ' || raw[n - 1] == '\t')) {
    raw[--n] = '\0';
  }
  if (n == 0) return;

  for (size_t i = 0; i < n; i++) {
    if (raw[i] >= 'a' && raw[i] <= 'z') {
      raw[i] = (char)(raw[i] - 'a' + 'A');
    }
  }

  if (strcmp(raw, "PING") == 0) {
    Serial.println(F("PONG"));
  } else if (strcmp(raw, "STATUS?") == 0) {
    printStatus();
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
    if (c == '\r') continue;
    if (c == '\n') {
      if (cmdOverflow) {
        cmdLen = 0;
        cmdOverflow = false;
        Serial.println(F("ERR,UNKNOWN,OVERFLOW"));
      } else if (cmdLen > 0) {
        cmdBuf[cmdLen] = '\0';
        processCommand(cmdBuf);
        cmdLen = 0;
      }
    } else if (cmdLen < CMD_BUF_SIZE - 1) {
      cmdBuf[cmdLen++] = c;
    } else {
      cmdOverflow = true;
    }
  }
}

// --- Non-Blocking Tasks ---
void updateHeartbeat(uint32_t now) {
  uint32_t blinkPeriod = (state == RUNNING || state == TESTING) ? 100UL : 500UL;
  if (now - lastLedToggle >= blinkPeriod) {
    lastLedToggle = now;
    ledLevel = !ledLevel;
    digitalWrite(PIN_HB, ledLevel ? HIGH : LOW);
  }
  if (now - lastSerialHb >= HB_SERIAL_MS) {
    lastSerialHb = now;
    Serial.print(F("HB,"));
    Serial.println(now);
  }
}

void updateStateMachine(uint32_t now) {
  if (state == RUNNING) {
    uint32_t elapsed = now - seqStart;
    if (elapsed >= SEQ_MS) {
      allRelaysOff();
      writeServoSafe(SERVO_HOME);
      cooldownEnd = now + COOLDOWN_MS;
      state = COOLDOWN;
      Serial.println(F("DONE,SEQ"));
      return;
    }
    if (now - lastServoTick >= SERVO_STEP_MS) {
      lastServoTick = now;
      if (activeMask & CH2) {
        // CH2 pump active: wave flag 0-1 s, sweep nozzle 0->180->0 from 1-3 s, then home
        if (elapsed < 1000UL) {
          writeServoSafe(triSweep(elapsed, 500UL));
        } else if (elapsed < 3000UL) {
          writeServoSafe(triSweep(elapsed - 1000UL, 2000UL));
        } else {
          writeServoSafe(SERVO_HOME);
        }
      } else {
        // No pump: wave flag 0-2 s, then home
        if (elapsed < 2000UL) {
          writeServoSafe(triSweep(elapsed, 500UL));
        } else {
          writeServoSafe(SERVO_HOME);
        }
      }
    }
  } else if (state == COOLDOWN) {
    if ((int32_t)(now - cooldownEnd) >= 0) {
      state = IDLE;
    }
  } else if (state == TESTING) {
    uint32_t elapsed = now - testStart;
    uint32_t relayWindow = TEST_STEP_MS * 4UL; // 3200 ms

    if (elapsed < relayWindow) {
      int8_t step = (int8_t)(elapsed / TEST_STEP_MS);
      if (step != lastTestStep) {
        lastTestStep = step;
        applyMask((uint8_t)(1 << step));
      }
    } else if (elapsed < relayWindow + TEST_SERVO_MS) {
      if (lastTestStep != 4) {
        lastTestStep = 4;
        allRelaysOff();
      }
      if (now - lastServoTick >= SERVO_STEP_MS) {
        lastServoTick = now;
        writeServoSafe(triSweep(elapsed - relayWindow, TEST_SERVO_MS));
      }
    } else {
      allRelaysOff();
      writeServoSafe(SERVO_HOME);
      state = IDLE;
      Serial.println(F("TEST,DONE"));
    }
  }
}

// --- Arduino Entry Points ---
void setup() {
  // Boot safety: drive relay pins HIGH before OUTPUT so active-LOW relays never chirp
  for (uint8_t i = 0; i < 4; i++) {
    digitalWrite(RELAY_PINS[i], HIGH);
    pinMode(RELAY_PINS[i], OUTPUT);
  }
  pinMode(PIN_HB, OUTPUT);
  digitalWrite(PIN_HB, LOW);

  servo.attach(PIN_SERVO);
  servo.write(SERVO_HOME);
  lastServoAngle = SERVO_HOME;

  Serial.begin(115200);
  lastSerialHb = millis();
  Serial.println(F("READY,SENTINELS,UNO"));
}

void loop() {
  handleSerial();
  uint32_t now = millis();
  updateHeartbeat(now);
  updateStateMachine(now);
}
