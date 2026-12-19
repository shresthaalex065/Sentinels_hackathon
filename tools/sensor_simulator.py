#!/usr/bin/env python3
"""Sentinels of the Field — PROTOCOL.md Serial Line Simulator.

Simulates Arduino Uno R3 serial responses for both firmware builds
defined in docs/PROTOCOL.md without requiring physical hardware:
  - input : 03_sensors_only.ino  (READY,SENSORS,UNO)
  - full  : Sentinels.ino        (READY,SENTINELS,UNO)

Usage:
    python3 tools/sensor_simulator.py --mode input --demo
    python3 tools/sensor_simulator.py --mode full --interactive
"""

import argparse
import sys
import time
from typing import List, Optional


class UnoSimulator:
    """In-memory state machine mirroring docs/PROTOCOL.md."""

    def __init__(self, mode: str = "input"):
        if mode not in ("input", "full"):
            raise ValueError(f"Invalid mode: {mode!r}. Expected 'input' or 'full'.")
        self.mode = mode
        self.stream_on = True
        self.state = "IDLE"  # IDLE | RUNNING | COOLDOWN | TESTING (full only)
        self.pir_l = 0
        self.pir_r = 0
        self.dist_l = 140
        self.dist_r = 165
        self.ir = 0
        self.last_seq: List[int] = []

    def boot_line(self) -> str:
        return "READY,SENSORS,UNO" if self.mode == "input" else "READY,SENTINELS,UNO"

    def sensors_line(self) -> str:
        return (
            f"SENSORS,PIR_L={self.pir_l},PIR_R={self.pir_r},"
            f"DIST_L={self.dist_l},DIST_R={self.dist_r},IR={self.ir}"
        )

    def motion_line(self) -> str:
        return (
            f"MOTION,PIR_L={self.pir_l},PIR_R={self.pir_r},"
            f"DIST_L={self.dist_l},DIST_R={self.dist_r}"
        )

    def status_line(self) -> str:
        if self.mode == "input":
            return (
                f"STATUS,PIR_L={self.pir_l},PIR_R={self.pir_r},"
                f"DIST_L={self.dist_l},DIST_R={self.dist_r},IR={self.ir}"
            )
        seq_str = ",".join(str(c) for c in self.last_seq) if self.last_seq else "-"
        return (
            f"STATUS,{self.state},PIR_L={self.pir_l},PIR_R={self.pir_r},"
            f"DIST_L={self.dist_l},DIST_R={self.dist_r},SEQ={seq_str}"
        )

    def handle_command(self, raw_cmd: str) -> Optional[str]:
        cmd = raw_cmd.strip()
        if not cmd:
            return None
        upper = cmd.upper()

        if upper == "PING":
            return "PONG"
        if upper == "STATUS?":
            return self.status_line()

        if self.mode == "input":
            if upper == "STREAM:ON":
                self.stream_on = True
                return "ACK,STREAM,ON"
            if upper == "STREAM:OFF":
                self.stream_on = False
                return "ACK,STREAM,OFF"
            return f"ERR,UNKNOWN,{upper}"

        # Full firmware commands
        if upper == "STOP":
            self.state = "IDLE"
            return "ACK,STOP"
        if upper == "TEST":
            if self.state in ("RUNNING", "TESTING"):
                return "ERR,BUSY"
            self.state = "TESTING"
            return "ACK,TEST"
        if upper.startswith("SEQ:"):
            if self.state in ("RUNNING", "TESTING"):
                return "ERR,BUSY"
            arg = upper[4:].strip()
            if arg == "ALL":
                channels = [1, 2, 3, 4]
            else:
                channels = sorted({int(ch) for ch in arg.split(",") if ch.strip() in {"1", "2", "3", "4"}})
            if not channels:
                return "ERR,EMPTY_SEQ"
            self.last_seq = channels
            self.state = "RUNNING"
            return "ACK,SEQ," + ",".join(str(c) for c in channels)

        return f"ERR,UNKNOWN,{upper}"


def run_demo(mode: str) -> None:
    sim = UnoSimulator(mode=mode)
    print(sim.boot_line())
    for cmd in ("PING", "STATUS?", "STREAM:ON"):
        print(f"> {cmd}")
        print(sim.handle_command(cmd))

    sim.pir_r = 1
    sim.dist_l = 45
    sim.dist_r = -1
    print(sim.sensors_line())
    print(sim.motion_line())

    if mode == "input":
        print("IR,DETECTED")
    else:
        print("> SEQ:1,3,4")
        print(sim.handle_command("SEQ:1,3,4"))
        print(sim.status_line())
        print("> SEQ:2")
        print(sim.handle_command("SEQ:2"))
        print("DONE,SEQ")
        sim.state = "IDLE"
        print("SCARE,FIRED,1,2,3,4")


def run_interactive(mode: str) -> None:
    sim = UnoSimulator(mode=mode)
    print(sim.boot_line(), flush=True)
    for line in sys.stdin:
        resp = sim.handle_command(line)
        if resp:
            print(resp, flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description="Dry-run PROTOCOL.md Uno serial lines")
    ap.add_argument("--mode", choices=["input", "full"], default="input", help="firmware build to simulate")
    ap.add_argument("--demo", action="store_true", help="print a scripted protocol walkthrough and exit")
    ap.add_argument("--interactive", action="store_true", help="read commands from stdin and print Uno replies")
    args = ap.parse_args()

    if args.interactive:
        run_interactive(args.mode)
        return 0

    run_demo(args.mode)
    return 0


if __name__ == "__main__":
    sys.exit(main())
