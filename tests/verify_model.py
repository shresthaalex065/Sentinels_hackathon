#!/usr/bin/env python3
"""Verify exported 5-class Teachable Machine model in ./model/."""

import argparse
import json
import os
import sys

DEFAULT_MODEL_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "model"
)
REQUIRED_FILES = ["model.json", "metadata.json", "weights.bin"]


def canonical_class(label: str):
    t = label.strip().lower()
    if "monkey" in t or "ape" in t or "macaque" in t:
        return "Monkey"
    if "human" in t or "person" in t or "worker" in t:
        return "Human"
    if "rodent" in t or "rat" in t or "mouse" in t or "mice" in t:
        return "Rodents"
    if "bird" in t or "crow" in t or "pigeon" in t:
        return "Birds"
    if "normal" in t or "empty" in t or "background" in t or "clear" in t:
        return "Normal"
    return None


def verify_dir(model_dir) -> int:
    model_dir = str(model_dir)
    print(f"Checking Teachable Machine model in: {model_dir}")
    missing = [f for f in REQUIRED_FILES if not os.path.isfile(os.path.join(model_dir, f))]
    if missing:
        print("FAIL: Missing required files in src/model/: " + ", ".join(missing))
        print("Export your Teachable Machine Image project as TensorFlow.js (Download my model)")
        print("and unzip model.json, metadata.json, and weights.bin into ./src/model/.")
        return 1

    weights_path = os.path.join(model_dir, "weights.bin")
    w_size = os.path.getsize(weights_path)
    if w_size < 1024:
        print(f"FAIL: weights.bin looks too small ({w_size} bytes).")
        return 1

    with open(os.path.join(model_dir, "metadata.json"), "r", encoding="utf-8") as f:
        meta = json.load(f)

    labels = meta.get("labels", [])
    print(f"Found {len(labels)} labels: {labels}")
    if len(labels) != 5:
        print(f"FAIL: Expected 5 classes, found {len(labels)}.")
        return 1

    mapped = {canonical_class(l) for l in labels}
    expected = {"Monkey", "Human", "Rodents", "Birds", "Normal"}
    missing_classes = expected - mapped
    if missing_classes:
        print("FAIL: Could not map these expected classes from metadata.json:", sorted(missing_classes))
        return 1

    with open(os.path.join(model_dir, "model.json"), "r", encoding="utf-8") as f:
        model_cfg = json.load(f)

    if "modelTopology" not in model_cfg or "weightsManifest" not in model_cfg:
        print("FAIL: model.json is missing modelTopology or weightsManifest.")
        return 1

    print(f"OK: weights.bin = {w_size / (1024 * 1024):.2f} MB")
    print("OK: All 5 required classes mapped cleanly ->", sorted(expected))
    print("PASS: Model is ready for Sentinels of the Field!")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Verify exported 5-class Teachable Machine model")
    ap.add_argument("--model-dir", default=DEFAULT_MODEL_DIR, help="Path to model directory (default: src/model)")
    args = ap.parse_args()
    return verify_dir(args.model_dir)


if __name__ == "__main__":
    sys.exit(main())
