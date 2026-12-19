#!/usr/bin/env python3
"""build_docs.py - Generate documentation.pdf and presentation.pdf.

These are the two PDFs the hackathon organisers require in the repository
root. Run from anywhere:

    python scripts/build_docs.py

Outputs (written to the repo root):
    documentation.pdf   - full written documentation
    presentation.pdf    - printable slide deck

Requires: fpdf2  (pip install fpdf2)
"""

from pathlib import Path

from fpdf import FPDF

ROOT = Path(__file__).resolve().parent.parent

NAVY = (11, 17, 32)        # #0b1120
GREEN = (21, 128, 61)
INK = (30, 41, 59)
SLATE = (71, 85, 105)
WHITE = (255, 255, 255)

REPO_URL = "github.com/shresthaalex065/Sentinels_hackathon"


# ---------------------------------------------------------------------------
# Documentation (portrait A4)
# ---------------------------------------------------------------------------
def heading(pdf, text, size=22, color=NAVY, gap=10):
    pdf.set_font("helvetica", "B", size)
    pdf.set_text_color(*color)
    pdf.multi_cell(0, gap, text, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)


def sub(pdf, text):
    heading(pdf, text, size=14, color=GREEN, gap=8)


def body(pdf, text):
    pdf.set_font("helvetica", "", 11)
    pdf.set_text_color(*INK)
    pdf.multi_cell(0, 6, text, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1.5)


def build_documentation():
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_margins(16, 16, 16)
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.add_page()

    # Cover
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 210, 46, style="F")
    pdf.set_xy(16, 12)
    pdf.set_font("helvetica", "B", 24)
    pdf.set_text_color(*WHITE)
    pdf.cell(0, 12, "Sentinels of the Field", new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(16)
    pdf.set_font("helvetica", "", 12)
    pdf.cell(0, 8, "Offline-First AI Crop Guardian - PWA + Arduino Uno R3",
             new_x="LMARGIN", new_y="NEXT")
    pdf.ln(14)
    pdf.set_font("helvetica", "", 10)
    pdf.set_text_color(*SLATE)
    pdf.multi_cell(0, 6, f"Hackathon documentation  |  Repository: {REPO_URL}",
                   new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)

    sub(pdf, "1. Overview")
    body(pdf,
         "Sentinels of the Field is a 100% offline-first Progressive Web App that "
         "protects crops from animals. It classifies live camera frames on-device "
         "into five field classes - Monkey, Human, Rodents, Birds and Normal - "
         "using a locally bundled Teachable Machine model, and drives an Arduino "
         "Uno R3 board for physical deterrence. Nothing is sent to the cloud: the "
         "model, the libraries and the whole user interface live inside the "
         "repository and run from a simple local web server.")

    sub(pdf, "2. The problem")
    body(pdf,
         "Crop raiding by monkeys, rodents and birds causes repeated, hard-to-monitor "
         "losses in the field. Cloud-based vision needs connectivity that fields "
         "rarely have, and it adds latency and privacy concerns. Farmers need a "
         "system that keeps working with no internet and reacts instantly.")

    sub(pdf, "3. The solution")
    body(pdf,
         "- Runs fully offline: installable PWA with a cache-first service worker.\n"
         "- On-device classification: TensorFlow.js + Teachable Machine in the browser.\n"
         "- Physical response: Arduino Uno R3 (relay / buzzer / servo) for deterrence.\n"
         "- Zero external CDNs: every dependency is vendored under lib/.")

    sub(pdf, "4. How it works")
    body(pdf,
         "1. The webcam captures a frame via getUserMedia.\n"
         "2. The frame is resized to 224 x 224 and fed to the local model.\n"
         "3. Teachable Machine returns a probability for each of the five classes.\n"
         "4. The top class above a confidence threshold triggers an action.\n"
         "5. The action is sent to the Arduino over the Web Serial API.\n"
         "6. The service worker keeps the whole app available offline.")

    sub(pdf, "5. Technology stack")
    body(pdf,
         "- Front-end: HTML, CSS and vanilla JavaScript (no framework, no CDN).\n"
         "- AI: TensorFlow.js 3.21.0 and @teachablemachine/image 0.8.6 (vendored).\n"
         "- Offline: Web App Manifest + Service Worker (cache \"sentinels-v1\").\n"
         "- Hardware link: Web Serial API + Arduino Uno R3.\n"
         "- Tooling: Python 3 (local server + model validator) and Git / GitHub.")

    sub(pdf, "6. The model")
    body(pdf,
         "- Classes: Monkey, Human, Rodents, Birds, Normal.\n"
         "- Input size: imageSize = 224.\n"
         "- Output layer: the final dense layer has units = 5.\n"
         "- Files: model/model.json, model/metadata.json, model/weights.bin.\n"
         "- Integrity is enforced by scripts/verify_model.py.")

    sub(pdf, "7. Repository structure")
    body(pdf,
         "sentinels/\n"
         "  index.html                     App shell (offline entry point)\n"
         "  manifest.json                  PWA manifest\n"
         "  sw.js                          Service worker (cache-first)\n"
         "  lib/                           Vendored AI libraries\n"
         "  model/                         Exported model + validation target\n"
         "  arduino/                       Arduino Uno R3 firmware\n"
         "  scripts/verify_model.py        Model integrity checker\n"
         "  scripts/build_docs.py          Documentation generator\n"
         "  documentation.pdf              This document\n"
         "  presentation.pdf               Project slide deck")

    sub(pdf, "8. Offline-first by design")
    body(pdf,
         "manifest.json makes the app installable (standalone display, dark theme "
         "#0b1120). sw.js pre-caches the app shell, the AI libraries and the model "
         "on install, and serves cache-first on every fetch. After a single visit "
         "the app opens and classifies with no network at all.")

    sub(pdf, "9. Hardware - Arduino Uno R3")
    body(pdf,
         "The arduino/ folder holds the firmware that receives commands over the "
         "serial link and drives the deterrent hardware. The browser talks to the "
         "board through the Web Serial API (Chrome or Edge on desktop) with the "
         "board connected over USB.")

    sub(pdf, "10. Setup and run")
    body(pdf,
         "1. Clone the repository.\n"
         "2. Confirm lib/tf.min.js and lib/teachablemachine-image.min.js exist.\n"
         "3. Place model/model.json, model/metadata.json and model/weights.bin in model/.\n"
         "4. Validate the model:  python scripts/verify_model.py\n"
         "5. Serve the folder:  python -m http.server 8000\n"
         "6. Open http://localhost:8000/ in the browser.")

    sub(pdf, "11. Team, workflow and automation")
    body(pdf,
         "Built during a 12-hour sprint using a plan - build - harden flow. Team "
         "roles: Website builder, AI trainer, Hardware manager and Presenter. Git "
         "uses a branch-per-task model with pull requests into main and a "
         "pull --rebase before pushing. A GitHub Action commits and pushes a "
         "heartbeat every hour so organisers always see repository activity.")

    sub(pdf, "12. Current status and limitations")
    body(pdf,
         "Working: the offline PWA shell, on-device classification and model "
         "validation. In progress: the live hardware <-> web link (Web Serial "
         "handshake and manual control). Known limitations: classification needs "
         "a camera and an open browser tab; Web Serial requires Chrome or Edge on "
         "desktop with the board plugged in; accuracy depends on lighting and "
         "dataset quality and drops with motion blur.")

    sub(pdf, "13. Repository rules honoured")
    body(pdf,
         "- No external CDNs anywhere in HTML, CSS or JS.\n"
         "- No placeholders, no TODO comments and no truncated functions.\n"
         "- Everything runs locally via python -m http.server 8000.")

    out = ROOT / "documentation.pdf"
    pdf.output(str(out))
    return out


# ---------------------------------------------------------------------------
# Presentation (landscape A4, one slide per page)
# ---------------------------------------------------------------------------
def title_slide(pdf, title, subtitle, footer):
    pdf.add_page()
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 297, 210, style="F")
    pdf.set_xy(24, 70)
    pdf.set_font("helvetica", "B", 40)
    pdf.set_text_color(*WHITE)
    pdf.cell(0, 18, title, new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(24)
    pdf.set_font("helvetica", "", 20)
    pdf.set_text_color(148, 226, 166)
    pdf.cell(0, 12, subtitle, new_x="LMARGIN", new_y="NEXT")
    pdf.set_x(24)
    pdf.ln(6)
    pdf.set_font("helvetica", "", 14)
    pdf.set_text_color(203, 213, 225)
    pdf.cell(0, 10, footer, new_x="LMARGIN", new_y="NEXT")


def slide(pdf, kicker, title, bullets):
    pdf.add_page()
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, 297, 30, style="F")
    pdf.set_xy(14, 8)
    pdf.set_font("helvetica", "B", 24)
    pdf.set_text_color(*WHITE)
    pdf.cell(0, 14, title, new_x="LMARGIN", new_y="NEXT")

    pdf.set_xy(14, 40)
    pdf.set_font("helvetica", "B", 13)
    pdf.set_text_color(*GREEN)
    pdf.cell(0, 8, kicker, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)

    pdf.set_font("helvetica", "", 16)
    pdf.set_text_color(*INK)
    for bullet in bullets:
        pdf.set_x(14)
        pdf.multi_cell(269, 11, bullet, new_x="LMARGIN", new_y="NEXT")


def build_presentation():
    pdf = FPDF(orientation="L", unit="mm", format="A4")
    pdf.set_margins(14, 14, 14)
    pdf.set_auto_page_break(auto=False)

    title_slide(
        pdf,
        "Sentinels of the Field",
        "Offline-First AI Crop Guardian",
        "PWA + TensorFlow.js + Arduino Uno R3   |   " + REPO_URL,
    )

    slide(pdf, "THE PROBLEM", "Crops lose the fight", [
        "- Monkeys, rodents and birds raid crops repeatedly, day and night.",
        "- Cloud vision needs internet that fields rarely have, plus adds latency.",
        "- Farmers need instant, private, always-on protection.",
    ])

    slide(pdf, "OUR SOLUTION", "A guardian that never goes offline", [
        "- 100% offline-first Progressive Web App - no cloud, no CDN.",
        "- On-device image classification in the browser.",
        "- Arduino Uno R3 delivers the physical deterrent.",
    ])

    slide(pdf, "HOW IT WORKS", "From frame to field action", [
        "1. Webcam captures a frame (getUserMedia).",
        "2. Frame is resized to 224 x 224 and classified locally.",
        "3. Top class above the threshold triggers an action.",
        "4. The action is sent to the Arduino over Web Serial.",
    ])

    slide(pdf, "TECH STACK", "Everything local, nothing remote", [
        "- HTML + CSS + vanilla JavaScript (no framework).",
        "- TensorFlow.js 3.21.0 + @teachablemachine/image 0.8.6, vendored in lib/.",
        "- Web App Manifest + Service Worker (cache \"sentinels-v1\").",
        "- Web Serial API + Arduino Uno R3.",
    ])

    slide(pdf, "THE MODEL", "Five field classes", [
        "- Monkey",
        "- Human",
        "- Rodents",
        "- Birds",
        "- Normal (background)",
    ])

    slide(pdf, "OFFLINE-FIRST", "Install it once, run it forever", [
        "- manifest.json makes the app installable (standalone, #0b1120).",
        "- sw.js pre-caches the shell, the libraries and the model.",
        "- Cache-first fetch: opens and classifies with no network.",
    ])

    slide(pdf, "HARDWARE", "Arduino Uno R3", [
        "- Receives commands over the USB serial link.",
        "- Drives relay / buzzer / servo for deterrence.",
        "- Browser talks to it through the Web Serial API (Chrome / Edge).",
    ])

    slide(pdf, "STATUS", "Demo and current state", [
        "- Working: offline app shell, on-device classification, model validation.",
        "- In progress: live hardware <-> web link and manual control.",
        "- Limits: needs a camera and an open tab; accuracy depends on lighting.",
    ])

    slide(pdf, "THE TEAM", "Roles", [
        "- Website builder - front-end, PWA shell, offline storage, Web Serial.",
        "- AI trainer - dataset, Teachable Machine model, validation.",
        "- Hardware manager - Arduino Uno R3 firmware and wiring.",
        "- Presenter - documentation, slides and demo.",
    ])

    out = ROOT / "presentation.pdf"
    pdf.output(str(out))
    return out


def main():
    doc = build_documentation()
    pres = build_presentation()
    for path in (doc, pres):
        size = path.stat().st_size
        print(f"wrote {path.name} ({size} bytes)")


if __name__ == "__main__":
    main()
