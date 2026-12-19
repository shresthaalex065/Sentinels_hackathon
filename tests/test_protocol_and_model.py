#!/usr/bin/env python3
"""Automated Python test suite for Sentinels of the Field."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "tests"))

from sensor_simulator import UnoSimulator
import verify_model


class TestProtocolSimulator(unittest.TestCase):
    def test_input_only_boot_and_commands(self):
        sim = UnoSimulator(mode="input")
        self.assertEqual(sim.boot_line(), "READY,SENSORS,UNO")
        self.assertEqual(sim.handle_command("PING"), "PONG")
        self.assertEqual(sim.handle_command("STREAM:OFF"), "ACK,STREAM,OFF")
        self.assertEqual(sim.handle_command("STREAM:ON"), "ACK,STREAM,ON")
        self.assertTrue(sim.sensors_line().startswith("SENSORS,PIR_L="))
        self.assertTrue(sim.motion_line().startswith("MOTION,PIR_L="))
        self.assertTrue(sim.status_line().startswith("STATUS,PIR_L="))
        # Input-only rejects output commands
        self.assertEqual(sim.handle_command("SEQ:1,3,4"), "ERR,UNKNOWN,SEQ:1,3,4")
        self.assertEqual(sim.handle_command("STOP"), "ERR,UNKNOWN,STOP")

    def test_full_firmware_seq_busy_and_stop(self):
        sim = UnoSimulator(mode="full")
        self.assertEqual(sim.boot_line(), "READY,SENTINELS,UNO")
        self.assertEqual(sim.handle_command("SEQ:1,3,4"), "ACK,SEQ,1,3,4")
        self.assertEqual(sim.handle_command("SEQ:2"), "ERR,BUSY")
        status = sim.status_line()
        self.assertIn("STATUS,RUNNING,", status)
        self.assertTrue(status.endswith("SEQ=1,3,4"))
        self.assertEqual(sim.handle_command("STOP"), "ACK,STOP")
        self.assertIn("STATUS,IDLE,", sim.status_line())
        self.assertEqual(sim.handle_command("SEQ:9"), "ERR,EMPTY_SEQ")


class TestVerifyModel(unittest.TestCase):
    def test_canonical_class_mapping(self):
        self.assertEqual(verify_model.canonical_class("Monkey"), "Monkey")
        self.assertEqual(verify_model.canonical_class("Human Worker"), "Human")
        self.assertEqual(verify_model.canonical_class("Rat / Rodents"), "Rodents")
        self.assertEqual(verify_model.canonical_class("Crow Birds"), "Birds")
        self.assertEqual(verify_model.canonical_class("Normal Empty"), "Normal")
        self.assertIsNone(verify_model.canonical_class("Tractor"))

    def test_valid_and_invalid_model_fixtures(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            (tmp / "metadata.json").write_text(
                json.dumps({"labels": ["Monkey", "Human", "Rodents", "Birds", "Normal"]}),
                encoding="utf-8",
            )
            (tmp / "model.json").write_text(
                json.dumps({"modelTopology": {}, "weightsManifest": []}),
                encoding="utf-8",
            )
            (tmp / "weights.bin").write_bytes(b"\x00" * 2048)
            self.assertEqual(verify_model.verify_dir(tmp), 0)

            # Missing class should fail
            (tmp / "metadata.json").write_text(
                json.dumps({"labels": ["Monkey", "Human", "Rodents", "Birds"]}),
                encoding="utf-8",
            )
            self.assertEqual(verify_model.verify_dir(tmp), 1)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestOfflinePwaIntegrity(unittest.TestCase):
    def test_zero_external_urls_and_core_assets_exist(self):
        src = ROOT / "src"
        for fname in ("index.html", "styles.css", "sw.js", "manifest.json"):
            text = (src / fname).read_text(encoding="utf-8")
            self.assertNotIn("https://", text, f"External HTTPS URL found in {fname}")
            self.assertNotIn("http://", text, f"External HTTP URL found in {fname}")

        required = [
            "index.html",
            "styles.css",
            "app.js",
            "sw.js",
            "manifest.json",
            "bg-day.svg",
            "bg-night.svg",
            "icons/icon-192.png",
            "icons/icon-512.png",
            "lib/tf.min.js",
            "lib/teachablemachine-image.min.js",
        ]
        for rel in required:
            self.assertTrue((src / rel).is_file(), f"Missing PWA asset: src/{rel}")

    def test_node_app_logic_suite(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not found on PATH")
        res = subprocess.run(
            [node, str(ROOT / "tests" / "test_app_logic.mjs")],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(res.returncode, 0, msg=res.stdout + "\n" + res.stderr)


if __name__ == "__main__":
    unittest.main()
