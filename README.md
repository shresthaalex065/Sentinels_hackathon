# Sentinels of the Field

A 100% offline-first AI crop-guardian **Progressive Web App** paired with an
**Arduino Uno R3** hardware controller. The app classifies camera frames
entirely in the browser using a local Teachable Machine model and drives the
field hardware over the serial port.

Everything runs locally - **no CDNs, no cloud, no network required** once loaded.

---

## Features

- Offline-first PWA: installable, service-worker cached, works with no internet.
- In-browser image classification with TensorFlow.js + Teachable Machine.
- Five field classes: **Monkey, Human, Rodents, Birds, Normal**.
- Arduino Uno R3 companion controller for physical deterrence.
- Zero external assets: every dependency lives under `lib/`.

---

## How it works

1. The webcam captures a frame via `getUserMedia`.
2. The frame is resized to **224 x 224** and classified locally in the browser.
3. Teachable Machine returns a probability for each of the five classes.
4. The top class above a confidence threshold triggers an action.
5. The action is sent to the Arduino over the **Web Serial API**.
6. The service worker keeps the whole app available **offline**.

Nothing ever leaves the device - the model, the libraries and the UI all run
from `python -m http.server 8000` with no network access.

---

## Project structure

```
sentinels/
├── index.html                     # App shell (offline entry point)
├── manifest.json                  # PWA manifest
├── sw.js                          # Service worker (cache-first, sentinels-v1)
├── documentation.pdf              # Written project documentation
├── presentation.pdf               # Project slide deck
├── lib/
│   ├── tf.min.js                  # TensorFlow.js (local copy)
│   └── teachablemachine-image.min.js
├── model/
│   ├── model.json                 # Exported Teachable Machine topology
│   ├── metadata.json              # Labels + imageSize (224)
│   └── weights.bin                # Exported weights
├── arduino/                       # Arduino Uno R3 firmware
├── scripts/
│   ├── verify_model.py            # Model integrity checker
│   └── build_docs.py              # Regenerates the two PDFs
└── .gitignore
```

---

## Setup

1. Clone the repository.
2. Confirm the browser AI libraries are in place:

   ```
   lib/tf.min.js
   lib/teachablemachine-image.min.js
   ```

3. Export your Teachable Machine model and drop the three files into `model/`:
   `model.json`, `metadata.json`, `weights.bin`.
4. Validate the model:

   ```
   python scripts/verify_model.py
   ```

   The script fails on stray exports (e.g. `metadata_2.json`), a wrong
   `imageSize`, a class list that is not the expected five, a final Dense layer
   whose `units` is not 5, or a `weights.bin` under 100 KB.

---

## Run locally

Serve the folder over HTTP (service workers need a real origin - `file://`
will not work):

```
python -m http.server 8000
```

Then open <http://localhost:8000/> in your browser.

To test offline behaviour: load the page once, stop the server, and reload -
the service worker serves the cached shell.

---

## Arduino Uno R3

The `arduino/` folder holds the firmware. Upload it with the Arduino IDE, then
connect the board over USB. The browser app talks to it through the Web Serial
API (Chrome / Edge). The device must be plugged in for hardware actions; the
vision pipeline itself stays fully offline in the browser.

---

## Model requirements

| Property        | Required value              |
| --------------- | --------------------------- |
| `imageSize`     | `224`                       |
| Classes         | `5`                         |
| Class names     | Monkey, Human, Rodents, Birds, Normal |
| Final Dense     | `units == 5`                |
| `weights.bin`   | binary, > 100 KB            |

---

## Team Git workflow

1. **Create a branch** per task, never commit directly to `main`:

   ```
   git checkout -b feat/<short-description>
   ```

2. **Keep commits small and focused** with present-tense messages:

   ```
   git add index.html sw.js
   git commit -m "Add offline shell and service worker cache"
   ```

3. **Sync before pushing** to avoid conflicts:

   ```
   git pull --rebase origin main
   git push -u origin feat/<short-description>
   ```

4. **Open a pull request** into `main` and request one review.
5. **Never commit** `__pycache__/`, `.vscode/`, OS clutter, or temporary
   backups - these are already covered by `.gitignore`. The `lib/`, `model/`,
   `arduino/`, `index.html`, `manifest.json`, and `sw.js` assets are tracked
   on purpose and must stay in the repo so the app remains offline-capable.
6. **Large binaries**: `weights.bin` is tracked as-is. If it grows past a few
   hundred MB, migrate it to Git LFS and update this README.

---

## Rules for this repository

- No external CDNs anywhere in HTML/CSS/JS.
- No placeholders, no `// TODO`, no truncated functions.
- Everything must run from `python -m http.server 8000`.
