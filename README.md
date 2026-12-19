# ISTS CATALYST Submission Form - Questions and Answers

Form: https://docs.google.com/forms/d/e/1FAIpQLSdfAK6rbDGQUA1dlOI_oS6ofnGDqybRL_Jpik8RInl18524kA/viewform

Replace every `[REPLACE: ...]` with your own details.

**1. CATALYST TEAM CODE**
[REPLACE: your team code, e.g. CT-000]

**2. CATALYST TEAMS REG NUMBERS**
[REPLACE: your registration numbers, comma separated]

**3. Declaration: I have read and agree to the Official Submission Guidelines above**
Tick: "I have read and agree to the Official Submission Guidelines (12-hour sprint, deadline 22:00 on 19 Dec 2026)"

**4. Team name**
[REPLACE: your team name]

**5. Team size (1 to 4) and full names of all team members**
[REPLACE: e.g. 4 - Alex Shrestha, Second Member, Third Member, Fourth Member]

**6. School name(s)**
[REPLACE: your school name(s)]

**7. Grade(s) of team members**
[REPLACE: e.g. 11, 12]

**8. Team lead email address**
shresthaalex065@gmail.com

**9. Team lead phone number**
[REPLACE: phone number]

**10. Project title**
Sentinels of the Field

**11. Project category (Software / Hardware / Both)**
Both

**12. One-line project summary**
An offline-first AI crop-guardian PWA that detects animal threats on-device and triggers an Arduino Uno R3 deterrent - no internet required.

**13. GitHub repository link (private repo with github.com/gtpropy added as collaborator)**
https://github.com/shresthaalex065/Sentinels_hackathon

**14. Link to demo video or photos (YouTube or Google Drive, access set to anyone with the link)**
[REPLACE: link to your demo video or photo folder]

**15. Problem statement: what problem does your project solve?**
Farmers lose crops to animals such as monkeys, rodents and birds every season. The losses are hard to monitor, happen mostly at night, and cloud-based AI cameras do not work in fields without reliable internet. The result is repeated, undetected crop raiding and lower yields.

**16. Proposed solution: how does your project solve it?**
An offline-first Progressive Web App that watches the field through a camera, classifies each frame on-device into five classes (Monkey, Human, Rodents, Birds, Normal) using a locally bundled TensorFlow.js + Teachable Machine model, and drives an Arduino Uno R3 to trigger a physical deterrent when a threat is detected. Because everything runs in the browser with no CDN and no cloud, it keeps working with zero internet.

**17. Technologies, tools and materials used**
Software: HTML, CSS and vanilla JavaScript; TensorFlow.js 3.21.0 and @teachablemachine/image 0.8.6 (both vendored locally); Web App Manifest + Service Worker for offline use; Web Serial API; Python 3 (local server and model validators); Git and GitHub.
Hardware: Arduino Uno R3, USB cable, relay / buzzer / servo deterrent module, breadboard and jumper wires, a webcam.
Materials: a labelled image dataset for the five classes used to train the Teachable Machine model.

**18. Implementation: how did you build it during the 12-hour sprint?**
We ran a plan - build - harden flow. In hour one we agreed the problem, the five threat classes and the architecture (offline PWA + Arduino). We then split into parallel tracks: (a) repository and offline shell, (b) AI model, (c) hardware, (d) UI and documentation. We scaffolded the repo, vendored the AI libraries locally so nothing depends on a CDN, wrote manifest.json and a cache-first service worker, trained and exported the 5-class model, added scripts/verify_model.py to enforce imageSize 224, five classes and a 5-unit final dense layer, generated documentation.pdf and presentation.pdf, and wired the UI to the board over the Web Serial API. We committed continuously and used an automated hourly GitHub Action so the commit history proves activity throughout the sprint.

**19. Individual contribution of each team member**
- [REPLACE: name] - Website builder: front-end UI, PWA shell, service worker / offline storage, Web Serial integration.
- [REPLACE: name] - AI trainer: dataset collection and labelling, Teachable Machine training, model export and validation.
- [REPLACE: name] - Hardware manager: Arduino Uno R3 firmware, wiring and the deterrent circuit.
- [REPLACE: name] - Presenter: documentation.pdf, presentation.pdf and the demo.

**20. Current functionality, unfinished features and known limitations**
Working: the offline-first PWA installs and runs with no internet; on-device 5-class classification (Monkey, Human, Rodents, Birds, Normal) from the webcam; the service worker caches the app shell, libraries and model; scripts/verify_model.py validates the model.
Unfinished: the live hardware <-> web link (Web Serial handshake and manual control) is still being completed, and end-to-end board actuation is not yet demoed live.
Known limitations: classification needs an active camera and an open browser tab; Web Serial requires Chrome or Edge on desktop with the board plugged in; accuracy depends on lighting and dataset quality and drops with motion blur.

**21. External resources, pre-existing components and third-party libraries used (write None if none)**
We used two open-source browser AI libraries, committed locally so the app makes zero external/CDN calls at runtime: TensorFlow.js v3.21.0 (lib/tf.min.js) and @teachablemachine/image v0.8.6 (lib/teachablemachine-image.min.js). We also use built-in browser APIs (Service Worker, Web Serial, getUserMedia) and Python's built-in http.server for local hosting. No other third-party code or assets were used; all application code is our own.

**22. AI tools used and how they were used (write None if none)**
Multiple LLMs were used to generate and refactor code, write boilerplate, explain errors and debug the HTML/CSS/JS, the Python model validators and the Arduino firmware. All design decisions, testing and integration were done by the team.

**23. Final declarations (tick all)**
- All development was done within the official 12-hour build sprint
- The repository is private and github.com/gtpropy has been added as a collaborator
- documentation.pdf and presentation.pdf are in the repository root and the repository follows the standard structure
- I will make no changes to the project after submission or after the 22:00 deadline
- All information is accurate and I understand it may be verified live by the organisers
