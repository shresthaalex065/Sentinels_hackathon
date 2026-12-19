# ISTS CATALYST Submission Form - Questions and Answers

**1. CATALYST TEAM CODE**


**2. CATALYST TEAMS REG NUMBERS**

**3. Team name**
[REPLACE: your team name]

**4. Team size (1 to 4) and full names of all team members**
 1.Alex Shrestha 
 2.Samrat Paudel
 3.Labin Poudel Chhetri
 4.Kanchan Sorali Magar

**5. School name(s)**
SOS HGS Gandaki

**6. Grade(s) of team members**
All 12

**7. Team lead email address**
samratpaudel2000@gmail.com

**8. Team lead phone number**
9700988105

**9. Project title**
Sentinels of the Field

**10. Project category (Software / Hardware / Both)**
Both

**11. One-line project summary**
An offline-first AI crop-guardian PWA that detects animal threats on-device and triggers an Arduino Uno R3 deterrent - no internet required.

**12. GitHub repository link (private repo with github.com/gtpropy added as collaborator)**
https://github.com/shresthaalex065/Sentinels_hackathon

**13. Link to demo video or photos (YouTube or Google Drive, access set to anyone with the link)**

**14. Problem statement: what problem does your project solve?**
Farmers lose crops to animals such as monkeys, rodents and birds every season. The losses are hard to monitor, happen mostly at night, and cloud-based AI cameras do not work in fields without reliable internet. The result is repeated, undetected crop raiding and lower yields.

**15. Proposed solution: how does your project solve it?**
An offline-first Progressive Web App that watches the field through a camera, classifies each frame on-device into five classes (Monkey, Human, Rodents, Birds, Normal) using a locally bundled TensorFlow.js + Teachable Machine model, and drives an Arduino Uno R3 to trigger a physical deterrent when a threat is detected. Because everything runs in the browser with no CDN and no cloud, it keeps working with zero internet.

**16. Technologies, tools and materials used**
Software: HTML, CSS and vanilla JavaScript; TensorFlow.js 3.21.0 and @teachablemachine/image 0.8.6 (both vendored locally); Web App Manifest + Service Worker for offline use; Web Serial API; Python 3 (local server and model validators); Git and GitHub.
Hardware: Arduino Uno R3, USB cable, relay / buzzer / servo deterrent module, breadboard and jumper wires, a webcam.
Materials: a labelled image dataset for the five classes used to train the Teachable Machine model.

**17. Implementation: how did you build it during the 12-hour sprint?**
We ran a plan - build - harden flow. In hour one we agreed the problem, the five threat classes and the architecture (offline PWA + Arduino). We then split into parallel tracks: (a) repository and offline shell, (b) AI model, (c) hardware, (d) UI and documentation. We scaffolded the repo, vendored the AI libraries locally so nothing depends on a CDN, wrote manifest.json and a cache-first service worker, trained and exported the 5-class model, added scripts/verify_model.py to enforce imageSize 224, five classes and a 5-unit final dense layer, generated documentation.pdf and presentation.pdf, and wired the UI to the board over the Web Serial API. We committed continuously and used an automated hourly GitHub Action so the commit history proves activity throughout the sprint.

**18. Individual contribution of each team member**
- Labin poudel Chhetri- Website builder: front-end UI, PWA shell, service worker / offline storage, Web Serial integration.
- Alex Shrestha - AI trainer: dataset collection and labelling, Teachable Machine training, model export and validation.
- Samrat Paudel - Hardware manager: Arduino Uno R3 firmware, wiring and the deterrent circuit.
- Kanchan Sorali Magar - Presenter: documentation.pdf, presentation.pdf and the demo.

**19. Current functionality, unfinished features and known limitations**
Working: the offline-first PWA installs and runs with no internet; on-device 5-class classification (Monkey, Human, Rodents, Birds, Normal) from the webcam; the service worker caches the app shell, libraries and model; scripts/verify_model.py validates the model.
Unfinished: the live hardware <-> web link (Web Serial handshake and manual control) is still being completed, and end-to-end board actuation is not yet demoed live.

**20. External resources, pre-existing components and third-party libraries used (write None if none)**
None

**21. AI tools used and how they were used (write None if none)**
Multiple LLMs were used to generate and refactor code, write boilerplate, explain errors and debug the HTML/CSS/JS, the Python model validators and the Arduino firmware. All design decisions, testing and integration were done by the team.

**22. Final declarations (tick all)**
- All development was done within the official 12-hour build sprint
- The repository is private and github.com/gtpropy has been added as a collaborator
- documentation.pdf and presentation.pdf are in the repository root and the repository follows the standard structure
- I will make no changes to the project after submission or after the 22:00 deadline
- All information is accurate and I understand it may be verified live by the organisers
