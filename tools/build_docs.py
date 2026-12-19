#!/usr/bin/env python3
"""build_docs.py - Generate documentation.pdf and presentation.pdf.

Outputs (written to the repository root):
    documentation.pdf   - technical documentation (A4 portrait)
    presentation.pdf    - 9-slide pitch deck for ISTS CATALYST judges (16:9 landscape)

Requires: fpdf2 (pip install fpdf2)
"""

from pathlib import Path
from fpdf import FPDF

ROOT = Path(__file__).resolve().parent.parent
LOGO_PNG = ROOT / "assets" / "logo.png"

NAVY = (15, 23, 42)         # #0f172a
FOREST = (22, 83, 55)       # #165337
GREEN = (21, 128, 61)       # #15803d
INK = (30, 41, 59)          # #1e293b
SLATE = (71, 85, 105)       # #475569
LIGHT_BG = (241, 245, 249)  # #f1f5f9
MINT_BG = (236, 253, 245)   # #ecfdf5
RED_BG = (254, 242, 242)    # #fef2f2
RED_TEXT = (185, 28, 28)    # #b91c1c
AMBER_BG = (255, 251, 235)  # #fffbeb
AMBER_TEXT = (180, 83, 9)   # #b45309
WHITE = (255, 255, 255)
BORDER = (203, 213, 225)

REPO_URL = "github.com/shresthaalex065/Sentinels_hackathon"


# ---------------------------------------------------------------------------
# Documentation (A4 Portrait)
# ---------------------------------------------------------------------------
def doc_section(pdf: FPDF, title: str) -> None:
    pdf.ln(2)
    pdf.set_font("helvetica", "B", 13)
    pdf.set_text_color(*FOREST)
    pdf.multi_cell(0, 7, title, new_x="LMARGIN", new_y="NEXT")
    pdf.set_draw_color(*GREEN)
    pdf.line(16, pdf.get_y(), 194, pdf.get_y())
    pdf.ln(2.5)


def doc_body(pdf: FPDF, text: str) -> None:
    pdf.set_font("helvetica", "", 10.5)
    pdf.set_text_color(*INK)
    pdf.multi_cell(0, 5.5, text, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1.5)


def doc_table(pdf: FPDF, headers, rows, col_widths) -> None:
    pdf.set_font("helvetica", "B", 9.5)
    pdf.set_fill_color(*FOREST)
    pdf.set_text_color(*WHITE)
    for h, w in zip(headers, col_widths):
        pdf.cell(w, 7, h, border=1, fill=True)
    pdf.ln()

    pdf.set_font("helvetica", "", 9)
    pdf.set_text_color(*INK)
    for idx, row in enumerate(rows):
        fill = (idx % 2 == 1)
        pdf.set_fill_color(*LIGHT_BG if fill else WHITE)
        for val, w in zip(row, col_widths):
            pdf.cell(w, 6.5, str(val), border=1, fill=fill)
        pdf.ln()
    pdf.ln(2)


def build_documentation() -> Path:
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_margins(16, 16, 16)
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.add_page()

    # Header Banner
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 210, 44, style="F")
    if LOGO_PNG.is_file():
        pdf.image(str(LOGO_PNG), x=16, y=9, w=24)
    pdf.set_xy(46, 10)
    pdf.set_font("helvetica", "B", 22)
    pdf.set_text_color(*WHITE)
    pdf.cell(0, 10, "Sentinels of the Field", new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(46)
    pdf.set_font("helvetica", "", 11)
    pdf.cell(0, 7, "Offline-First AI Crop Guardian - Technical Documentation", new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(46)
    pdf.set_font("helvetica", "", 9)
    pdf.set_text_color(203, 213, 225)
    pdf.cell(0, 6, f"ISTS CATALYST Hackathon | SOS HGS Gandaki | {REPO_URL}", new_x="LMARGIN", new_y="NEXT")
    pdf.set_y(50)

    doc_section(pdf, "1. Problem Statement")
    doc_body(
        pdf,
        "Smallholder farmers lose crops every season to wildlife such as monkeys, birds, and rodents. "
        "Raids frequently occur at night or in fields without reliable internet connectivity. Cloud-dependent "
        "AI cameras fail offline, introduce latency, and incur ongoing data costs. Farmers need an instant, "
        "low-cost, offline-capable guardian that deters pests without harming farm workers."
    )

    doc_section(pdf, "2. Proposed Solution")
    doc_body(
        pdf,
        "Sentinels of the Field is a 100% offline-first Progressive Web App (src/) paired with an Arduino Uno R3 "
        "sensor and deterrent rig (hardware/). All AI vision runs locally in the browser using vendored "
        "TensorFlow.js 3.21.0 and @teachablemachine/image 0.8.6 with zero external CDNs or cloud APIs. "
        "A cache-first Service Worker (src/sw.js, sentinels-v3) ensures the dashboard, libraries, and model "
        "keep running without internet."
    )

    doc_section(pdf, "3. System Architecture & Hardware Wiring")
    doc_body(
        pdf,
        "The host laptop powers the Arduino Uno R3 over USB (115200 baud, 8N1) and runs the offline PWA in "
        "Chrome or Edge. Deterrent actuators are powered from a dedicated external 5V power bank rail decoupled "
        "with a 1000uF electrolytic capacitor, sharing a single common GND wire with the Uno."
    )
    doc_table(
        pdf,
        ["Uno Pin", "Component", "Role / Protection"],
        [
            ["D2 / D3", "HC-SR04 Left (TRIG / ECHO)", "Left perimeter ultrasonic ranging (cm)"],
            ["D4 / D5", "HC-SR04 Right (TRIG / ECHO)", "Right perimeter ultrasonic ranging (cm)"],
            ["D6 / D7", "HC-SR501 PIR Left / Right", "Passive infrared motion detection (0/1)"],
            ["A0", "IR Module", "Close-range / touchless trigger"],
            ["D8 - D11", "4-Ch 5V Active-LOW Relay (CH1-4)", "CH1 Repeller, CH2 Strobe, CH3 Pump+1N4007, CH4 Buzzer"],
            ["A3", "Servo Motor (PWM)", "Flag wave (0-2s) & nozzle sweep (1-3s), 90 deg home"],
        ],
        [26, 64, 88],
    )

    doc_section(pdf, "4. Offline 5-Class AI & Human Safety Shield")
    doc_body(
        pdf,
        "- Canonical 5 Classes: Monkey, Birds, Rodents (pests), Human (protected), Normal (clear).\n"
        "- Camera & Preprocessing: Captures webcam frames via getUserMedia() every 350 ms at 224x224.\n"
        "- Human Safety Shield: If Human probability >= humanThr (0.50), all deterrents are immediately "
        "suppressed, the traffic light enters HUMAN SAFE HOLD, and an urgent STOP is sent on full firmware.\n"
        "- Anti-Habituation Escalation: Auto Guard rotates/escalates channels across CH1-CH4 when pests "
        "persist, respecting the 6 s run + 3 s cooldown (9 s minimum cycle)."
    )

    doc_section(pdf, "5. Serial Protocol (docs/PROTOCOL.md)")
    doc_body(
        pdf,
        "UnoLink (src/app.js) auto-detects firmware from the boot READY line (or STATUS? fallback):\n"
        "- Input-only (READY,SENSORS,UNO): Emits 1 Hz SENSORS, MOTION, and IR,DETECTED. Host NEVER sends "
        "SEQ, STOP, or TEST.\n"
        "- Full (READY,SENTINELS,UNO): Accepts SEQ:<mask>, SEQ:ALL, STOP, TEST, PING, STATUS?. "
        "SEQ duration is fixed at 6 s in firmware; selManualDur is never injected into SEQ commands.\n"
        "- Comma-safe STATUS parsing: Handles trailing SEQ=1,3,4 masks and flags links stale after >5 s."
    )

    doc_section(pdf, "6. Testing & Verification")
    doc_body(
        pdf,
        "- tests/test_app_logic.mjs (Node.js): Verifies PROTOCOL.md parsing, input-only safety gating, "
        "selManualDur isolation, 5-class label mapping, and Human Safety Shield STOP behavior.\n"
        "- tests/test_protocol_and_model.py (Python unittest): Tests tools/sensor_simulator.py, "
        "tests/verify_model.py, and zero-external-URL PWA integrity.\n"
        "- Offline Server Check: python3 -m http.server 8000 --directory src serves all assets with HTTP 200 OK."
    )

    doc_section(pdf, "7. Team Contributions, Disclosure & Future Work")
    doc_body(
        pdf,
        "Team (SOS HGS Gandaki): Labin Poudel Chhetri (PWA & Web Serial), Alex Shrestha (5-Class AI Model), "
        "Samrat Paudel (Hardware & Wiring), Kanchan Sorali Magar (Firmware, Docs & Demo).\n"
        "AI & External Tools: TensorFlow.js 3.21.0, @teachablemachine/image 0.8.6, pyserial, fpdf2; "
        "LLMs assisted with refactoring and test scaffolding, verified by the team.\n"
        "Current Limitations & Future Work: Exported Teachable Machine weights must be placed in src/model/, "
        "and Sentinels.ino will be reflashed once the relay module and servo are reattached for live field trials."
    )

    out = ROOT / "documentation.pdf"
    pdf.output(str(out))
    return out


# ---------------------------------------------------------------------------
# Presentation (16:9 Landscape Slide Deck)
# ---------------------------------------------------------------------------
def new_slide(pdf: FPDF, num: int, total: int, title: str, subtitle: str = "") -> None:
    pdf.add_page()
    # Top bar
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 297, 26, style="F")
    if LOGO_PNG.is_file():
        pdf.image(str(LOGO_PNG), x=10, y=5, w=16)
    pdf.set_xy(30, 5)
    pdf.set_font("helvetica", "B", 16)
    pdf.set_text_color(*WHITE)
    pdf.cell(210, 9, title)
    pdf.set_xy(30, 14.5)
    pdf.set_font("helvetica", "", 9.5)
    pdf.set_text_color(186, 230, 253)
    pdf.cell(210, 6, subtitle)

    # Slide counter
    pdf.set_xy(250, 8)
    pdf.set_font("helvetica", "B", 10)
    pdf.set_text_color(*WHITE)
    pdf.cell(36, 8, f"{num} / {total}", align="R")

    # Footer
    pdf.set_xy(12, 155)
    pdf.set_font("helvetica", "", 8)
    pdf.set_text_color(*SLATE)
    pdf.cell(273, 6, "Sentinels of the Field  |  ISTS CATALYST Hackathon  |  Offline-First AI + Arduino Uno R3", align="L")


def card(pdf: FPDF, x, y, w, h, title, lines, bg=LIGHT_BG, title_color=FOREST):
    pdf.set_fill_color(*bg)
    pdf.set_draw_color(*BORDER)
    pdf.rect(x, y, w, h, style="DF")
    pdf.set_xy(x + 4, y + 3.5)
    pdf.set_font("helvetica", "B", 11.5)
    pdf.set_text_color(*title_color)
    pdf.cell(w - 8, 6.5, title)
    pdf.set_xy(x + 4, y + 11.5)
    pdf.set_font("helvetica", "", 10)
    pdf.set_text_color(*INK)
    for line in lines:
        pdf.set_x(x + 4)
        pdf.multi_cell(w - 8, 5.2, line)
        pdf.ln(1)


def build_presentation() -> Path:
    pdf = FPDF(orientation="L", unit="mm", format=(167, 297))
    pdf.set_auto_page_break(auto=False)
    total = 9

    # Slide 1: Title
    pdf.add_page()
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 297, 167, style="F")
    if LOGO_PNG.is_file():
        pdf.image(str(LOGO_PNG), x=24, y=34, w=34)
    pdf.set_xy(66, 36)
    pdf.set_font("helvetica", "B", 30)
    pdf.set_text_color(*WHITE)
    pdf.cell(210, 14, "Sentinels of the Field")
    pdf.set_xy(66, 52)
    pdf.set_font("helvetica", "", 15)
    pdf.set_text_color(134, 239, 172)
    pdf.cell(210, 9, "Offline-First AI Crop Guardian & Arduino Uno R3 Deterrent")
    pdf.set_xy(24, 86)
    pdf.set_font("helvetica", "", 11.5)
    pdf.set_text_color(226, 232, 240)
    pdf.multi_cell(
        248,
        7,
        "ISTS CATALYST 12-Hour Hackathon  |  SOS Hermann Gmeiner School Gandaki\n"
        "Team: Labin Poudel Chhetri (PWA & Serial)  |  Alex Shrestha (AI Model)  |  "
        "Samrat Paudel (Hardware)  |  Kanchan Sorali Magar (Firmware & Demo)",
    )

    # Slide 2: Problem for Farm Workers
    new_slide(pdf, 2, total, "Problem for Farm Workers", "Why existing farm monitoring falls short")
    card(pdf, 14, 34, 86, 110, "Recurring Crop Raids", [
        "- Monkeys, birds, and rodents damage crops daily and at night.",
        "- Manual guarding is exhausting and impossible 24/7.",
        "- Static scarecrows lose effect quickly due to animal habituation.",
    ], bg=AMBER_BG, title_color=AMBER_TEXT)
    card(pdf, 106, 34, 86, 110, "No Field Internet", [
        "- Rural farms lack reliable Wi-Fi or mobile data.",
        "- Cloud AI cameras stop working offline and add latency.",
        "- Subscription and bandwidth costs are unsustainable.",
    ], bg=RED_BG, title_color=RED_TEXT)
    card(pdf, 198, 34, 85, 110, "Worker Safety Risk", [
        "- Blind motion-triggered alarms or sprays can hit farm workers.",
        "- Farmers need a system that distinguishes humans from pests.",
    ], bg=MINT_BG, title_color=FOREST)

    # Slide 3: Our Solution
    new_slide(pdf, 3, total, "Our Solution", "100% Offline-First PWA + Arduino Uno R3")
    card(pdf, 14, 34, 130, 110, "Edge AI in the Browser (src/)", [
        "- Runs locally via python3 -m http.server 8000 --directory src.",
        "- Zero external URLs or CDNs: TensorFlow.js & Teachable Machine are vendored in src/lib/.",
        "- Service Worker (sw.js) caches the entire app shell offline.",
    ], bg=MINT_BG, title_color=FOREST)
    card(pdf, 152, 34, 131, 110, "Physical Deterrence (hardware/)", [
        "- Connects to Arduino Uno R3 over USB Web Serial (115200 baud).",
        "- Perimeter sensors (HC-SR04, PIR, IR) + 4-channel relay deterrents.",
        "- Automatic Human Safety Shield & Simulation Lock for safe demos.",
    ], bg=LIGHT_BG, title_color=NAVY)

    # Slide 4: Live Dashboard & Day/Night UX
    new_slide(pdf, 4, total, "Live Dashboard & Day/Night UX", "Designed for outdoor sunlight and night patrols")
    card(pdf, 14, 34, 86, 110, "Day & Night Themes", [
        "- Scenic Day (bg-day.svg) and high-contrast Night (bg-night.svg) modes.",
        "- Instant traffic-light status: Clear, Watch, Close Threat, Human Safe Hold.",
    ], bg=LIGHT_BG)
    card(pdf, 106, 34, 86, 110, "One-Tap Controls", [
        "- Start Camera, Auto Guard, Connect Uno, and Escape Emergency STOP.",
        "- Live 5-class confidence bars and left/right sensor distance readouts.",
    ], bg=MINT_BG)
    card(pdf, 198, 34, 85, 110, "Simulation Lock", [
        "- Safely dry-run deterrents virtually when Uno is disconnected or input-only.",
        "- Timestamped offline event log with zero cloud telemetry.",
    ], bg=AMBER_BG, title_color=AMBER_TEXT)

    # Slide 5: Offline 5-Class AI + Human Safety
    new_slide(pdf, 5, total, "Offline 5-Class AI + Human Safety Shield", "Zero-cloud vision with strict human priority")
    card(pdf, 14, 34, 130, 110, "5-Class Teachable Machine Model", [
        "- Pests: Monkey, Birds, Rodents",
        "- Protected: Human",
        "- Safe: Normal (empty field)",
        "- 224x224 webcam frames evaluated every 350 ms.",
    ], bg=LIGHT_BG)
    card(pdf, 152, 34, 131, 110, "Human Safety Shield (humanThr = 0.50)", [
        "- Overrides Auto Guard and manual triggers immediately.",
        "- Locks UI into HUMAN SAFE HOLD.",
        "- Sends urgent STOP on full firmware (never on input-only).",
    ], bg=RED_BG, title_color=RED_TEXT)

    # Slide 6: Hardware & Wiring
    new_slide(pdf, 6, total, "Hardware & Wiring", "Exact pin map & isolated 5V actuator rail")
    card(pdf, 14, 34, 132, 110, "Sensors & Actuators", [
        "- D2/D3: HC-SR04 Left  |  D4/D5: HC-SR04 Right",
        "- D6/D7: HC-SR501 PIR Left / Right  |  A0: IR Module",
        "- D8-D11: 4-Ch Active-LOW Relay (Repeller, Strobe, Pump, Buzzer)",
        "- A3: Servo (flag wave & nozzle sweep, 90 deg home)",
    ], bg=LIGHT_BG)
    card(pdf, 154, 34, 129, 110, "Power & Electrical Safety", [
        "- Uno R3 powered by laptop USB cable only.",
        "- External 5V power bank drives relays, pump, and servo.",
        "- 1000uF capacitor decouples 5V rail spikes.",
        "- 1N4007 flyback diode across CH3 5V water pump.",
        "- Single Uno GND wire tied to external 5V rail GND.",
    ], bg=MINT_BG)

    # Slide 7: Anti-Habituation & Protocol
    new_slide(pdf, 7, total, "Anti-Habituation & Serial Protocol", "Safe handshake between Uno R3 and PWA")
    card(pdf, 14, 34, 132, 110, "Firmware Auto-Detection", [
        "- READY,SENSORS,UNO -> Input-only (never send SEQ/STOP/TEST).",
        "- READY,SENTINELS,UNO -> Full build (SEQ:<mask>, STOP, TEST).",
        "- Comma-safe STATUS parser handles SEQ=1,3,4.",
        "- Stale link (>5 s) blocks SEQ commands for safety.",
    ], bg=LIGHT_BG)
    card(pdf, 154, 34, 129, 110, "Anti-Habituation Escalation", [
        "- Cycles deterrent channels across CH1-CH4 on repeat sightings.",
        "- Fixed 6 s SEQ duration (selManualDur never injected into SEQ).",
        "- Enforces 3 s firmware cooldown (9 s min cycle).",
    ], bg=AMBER_BG, title_color=AMBER_TEXT)

    # Slide 8: Testing & Verification
    new_slide(pdf, 8, total, "Testing & Verification", "Automated checks for protocol, safety, and offline PWA")
    card(pdf, 14, 34, 269, 110, "Verified Automated Suite (tests/ & tools/)", [
        "- tests/test_app_logic.mjs: Runs src/app.js in Node.js to verify PROTOCOL.md parsing, input-only safety gating, selManualDur isolation, 5-class label mapping, and Human Safety Shield STOP.",
        "- tests/test_protocol_and_model.py: Python unittest suite covering sensor_simulator.py, verify_model.py, and zero-external-URL PWA integrity.",
        "- tools/sensor_simulator.py & tools/serial_logger.py: Dry-run protocol telemetry and log real Uno serial lines.",
        "- Local server check: python3 -m http.server 8000 --directory src serves all assets with HTTP 200 OK.",
    ], bg=MINT_BG)

    # Slide 9: Current Progress & Next Steps
    new_slide(pdf, 9, total, "Current Progress & Next Steps", "Honest status at hackathon freeze")
    card(pdf, 14, 34, 132, 110, "Working Today", [
        "- Offline-first PWA in src/ with zero external CDNs.",
        "- Full Web Serial UnoLink + safety gating + Human Safety Shield.",
        "- Automated JS + Python test suite passing.",
        "- BOM, wiring guide, serial logger, and protocol simulator.",
    ], bg=MINT_BG)
    card(pdf, 154, 34, 129, 110, "Next Steps", [
        "- Drop exported 5-class Teachable Machine weights into src/model/ and run tests/verify_model.py.",
        "- Reflash Sentinels.ino when 4-channel relay module and servo are reattached.",
        "- Field-test enclosure and solar/power-bank endurance.",
    ], bg=LIGHT_BG)

    out = ROOT / "presentation.pdf"
    pdf.output(str(out))
    return out


if __name__ == "__main__":
    doc_path = build_documentation()
    pres_path = build_presentation()
    print(f"Generated {doc_path}")
    print(f"Generated {pres_path}")
