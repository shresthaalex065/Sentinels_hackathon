#!/usr/bin/env python3
"""Sentinels of the Field — PROTOCOL.md Output-Controller Serial Simulator.

Simulates the output-only Arduino Uno R3 firmware (Sentinels.ino)
defined in docs/PROTOCOL.md without requiring physical hardware.

Usage:
    python3 tools/sensor_simulator.py --demo
    python3 tools/sensor_simulator.py --interactive
"""

import argparse
import sys
import time
from typing import List, Optional


class UnoSimulator:
    """In-memory state machine mirroring output-only Sentinels.ino."""

    def __init__(self):
        self.state = "IDLE"  # IDLE | RUNNING | COOLDOWN | TESTING
        self.last_seq: List[int] = []
        self._t0 = time.monotonic()

    def boot_line(self) -> str:
        return "READY,SENTINELS,UNO"

    def hb_line(self) -> str:
        ms = int((time.monotonic() - self._t0) * 1000)
        return f"HB,{ms}"

    def status_line(self) -> str:
        seq_str = ",".join(str(c) for c in self.last_seq) if self.last_seq else "-"
        return f"STATUS,{self.state},SEQ={seq_str}"

    def handle_command(self, raw_cmd: str) -> Optional[str]:
        cmd = raw_cmd.strip()
        if not cmd:
            return None
        upper = cmd.upper()

        if upper == "PING":
            return "PONG"
        if upper == "STATUS?":
            return self.status_line()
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


def run_demo() -> None:
    sim = UnoSimulator()
    print(sim.boot_line())
    print(sim.hb_line())
    for cmd in ("PING", "STATUS?", "SEQ:1,2,3", "SEQ:2", "STATUS?", "STOP", "TEST", "STOP"):
        print(f"> {cmd}")
        print(sim.handle_command(cmd))


def run_interactive() -> None:
    sim = UnoSimulator()
    print(sim.boot_line(), flush=True)
    for line in sys.stdin:
        resp = sim.handle_command(line)
        if resp:
            print(resp, flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description="Sentinels PROTOCOL.md Uno Output Simulator")
    ap.add_argument("--demo", action="store_true", help="Run a scripted protocol demo")
    ap.add_argument("--interactive", action="store_true", help="Read commands from stdin")
    args = ap.parse_args()

    if args.interactive:
        run_interactive()
    else:
        run_demo()
    return 0


if __name__ == "__main__":
    sys.exit(main())
