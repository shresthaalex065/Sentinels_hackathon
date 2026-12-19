#!/usr/bin/env python3
"""verify_model.py - Validate the exported Teachable Machine model assets.

Used by "Sentinels of the Field" to guarantee the browser AI model is the
expected shape before the offline PWA ever loads it.

Checks performed:
  1. Required files exist: model/model.json, model/metadata.json, model/weights.bin
  2. No stray / duplicate exports (e.g. metadata_2.json, model_2.json, weights_2.bin)
  3. metadata.json declares imageSize == 224
  4. metadata.json declares exactly 5 classes covering:
     Monkey, Human, Rodents (Rat), Birds, Normal
  5. The final Dense layer in model.json has units == 5
  6. weights.bin is a valid, non-empty binary file larger than 100 KB

Exit code 0 = every check passed, 1 = at least one check failed.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "model"

MODEL_JSON = MODEL_DIR / "model.json"
METADATA_JSON = MODEL_DIR / "metadata.json"
WEIGHTS_BIN = MODEL_DIR / "weights.bin"

REQUIRED_FILES = (MODEL_JSON, METADATA_JSON, WEIGHTS_BIN)
EXPECTED_BASENAMES = {path.name for path in REQUIRED_FILES}

EXPECTED_IMAGE_SIZE = 224
EXPECTED_CLASS_COUNT = 5
EXPECTED_UNITS = 5
MIN_WEIGHTS_BYTES = 100 * 1024  # 100 KB

# Each expected class is a canonical name plus the accepted keyword variants
# (matched case-insensitively as substrings of an exported label).
EXPECTED_CLASSES = [
    ("Monkey", ["monkey", "monkeys", "ape", "primate"]),
    ("Human", ["human", "humans", "person", "people"]),
    ("Rodents", ["rodent", "rodents", "rat", "rats", "mouse", "mice"]),
    ("Birds", ["bird", "birds", "avian"]),
    ("Normal", ["normal", "background", "none", "healthy", "empty"]),
]

errors: list[str] = []
checks_passed = 0
checks_total = 0


def ok(message: str) -> None:
    global checks_passed, checks_total
    checks_total += 1
    checks_passed += 1
    print(f"  [OK]   {message}")


def fail(message: str) -> None:
    global checks_total
    checks_total += 1
    errors.append(message)
    print(f"  [FAIL] {message}")


def info(message: str) -> None:
    print(f"  [INFO] {message}")


def load_json(path: Path, label: str):
    try:
        with path.open("r", encoding="utf-8") as handle:
            return json.load(handle)
    except json.JSONDecodeError as exc:
        fail(f"{label} is not valid JSON: {exc}")
    except OSError as exc:
        fail(f"{label} could not be read: {exc}")
    return None


def check_required_files() -> bool:
    print("Checking required files...")
    all_present = True
    for path in REQUIRED_FILES:
        if path.is_file() and path.stat().st_size > 0:
            ok(f"{path.name} exists ({path.stat().st_size} bytes)")
        else:
            all_present = False
            fail(f"{path.name} is missing or empty at {path}")
    return all_present


def check_no_stray_files() -> None:
    print("Checking for stray / duplicate exports...")
    if not MODEL_DIR.is_dir():
        fail(f"model directory not found at {MODEL_DIR}")
        return

    strays: list[str] = []
    for entry in sorted(MODEL_DIR.iterdir()):
        if not entry.is_file():
            continue
        if entry.name in EXPECTED_BASENAMES:
            continue
        # Duplicate-suffix exports such as metadata_2.json / weights_3.bin.
        if re.search(r"_\d+(\.[^.]+)?$", entry.name):
            strays.append(entry.name)
        # Any other unexpected model artifact of the same types.
        elif entry.suffix.lower() in {".json", ".bin"}:
            strays.append(entry.name)

    if strays:
        fail(f"stray model files found (remove them): {', '.join(strays)}")
    else:
        ok("no stray files in model/")


def check_image_size(metadata) -> None:
    print("Checking image size...")
    if not isinstance(metadata, dict):
        fail("metadata.json could not be parsed; skipping imageSize check")
        return

    image_size = metadata.get("imageSize")
    if image_size is None:
        fail("metadata.json is missing the 'imageSize' field")
        return

    if image_size == EXPECTED_IMAGE_SIZE:
        ok(f"imageSize == {EXPECTED_IMAGE_SIZE}")
    else:
        fail(f"imageSize is {image_size}, expected {EXPECTED_IMAGE_SIZE}")


def check_labels(metadata) -> None:
    print("Checking class labels...")
    if not isinstance(metadata, dict):
        fail("metadata.json could not be parsed; skipping label check")
        return

    labels = metadata.get("labels")
    if not isinstance(labels, list) or not labels:
        fail("metadata.json is missing a non-empty 'labels' list")
        return

    if len(labels) != EXPECTED_CLASS_COUNT:
        fail(f"metadata.json has {len(labels)} classes, expected {EXPECTED_CLASS_COUNT}")
    else:
        ok(f"metadata.json declares {EXPECTED_CLASS_COUNT} classes")

    lowered = [str(label).lower() for label in labels]
    for canonical, variants in EXPECTED_CLASSES:
        matched = any(
            any(variant in label for variant in variants) for label in lowered
        )
        if matched:
            ok(f"class present: {canonical}")
        else:
            fail(
                f"missing class '{canonical}' "
                f"(accepted variants: {', '.join(variants)})"
            )


def check_final_dense_units(model) -> None:
    print("Checking final Dense layer units...")
    if not isinstance(model, dict):
        fail("model.json could not be parsed; skipping layer check")
        return

    try:
        layers = (
            model["modelTopology"]["model_config"]["config"]["layers"]
        )
    except (KeyError, TypeError):
        fail("model.json has no modelTopology.config.layers chain")
        return

    if not isinstance(layers, list) or not layers:
        fail("model.json contains no layers")
        return

    dense_layers = [
        layer
        for layer in layers
        if str(layer.get("class_name", "")).lower() == "dense"
    ]
    if not dense_layers:
        fail("model.json contains no Dense layer")
        return

    final_dense = dense_layers[-1]
    units = final_dense.get("config", {}).get("units")
    if units == EXPECTED_UNITS:
        ok(f"final Dense layer units == {EXPECTED_UNITS}")
    else:
        fail(f"final Dense layer units is {units}, expected {EXPECTED_UNITS}")


def check_weights_binary() -> None:
    print("Checking weights.bin...")
    if not WEIGHTS_BIN.is_file():
        fail("weights.bin is missing")
        return

    size = WEIGHTS_BIN.stat().st_size
    if size <= MIN_WEIGHTS_BYTES:
        fail(f"weights.bin is {size} bytes, expected more than {MIN_WEIGHTS_BYTES} bytes")
    else:
        ok(f"weights.bin size is {size} bytes (> {MIN_WEIGHTS_BYTES})")

    try:
        head = WEIGHTS_BIN.read_bytes()[:4096]
    except OSError as exc:
        fail(f"weights.bin could not be read: {exc}")
        return

    if not head:
        fail("weights.bin is empty")
        return

    # A valid float32 weight blob is binary: it should contain bytes outside
    # the printable ASCII / whitespace range.
    non_text = sum(
        1 for byte in head if byte < 0x09 or (0x0E <= byte < 0x20) or byte >= 0x7F
    )
    if non_text > 0:
        ok("weights.bin looks like valid binary data")
    else:
        fail("weights.bin appears to be text, not a binary weight blob")


def main() -> int:
    print("=" * 62)
    print("Sentinels of the Field - model verification")
    print(f"model dir: {MODEL_DIR}")
    print("=" * 62)

    files_present = check_required_files()
    check_no_stray_files()

    metadata = load_json(METADATA_JSON, "metadata.json") if METADATA_JSON.is_file() else None
    check_image_size(metadata)
    check_labels(metadata)

    model = load_json(MODEL_JSON, "model.json") if MODEL_JSON.is_file() else None
    check_final_dense_units(model)

    check_weights_binary()

    print("=" * 62)
    if errors:
        print(f"FAILED: {len(errors)} check(s) failed ({checks_passed}/{checks_total} passed).")
        for message in errors:
            print(f"  - {message}")
        print("=" * 62)
        return 1

    if not files_present:
        print("FAILED: required model files are missing.")
        return 1

    print(f"PASSED: all {checks_total} checks passed.")
    print("=" * 62)
    return 0


if __name__ == "__main__":
    sys.exit(main())
