#!/usr/bin/env python3
"""Sentinels of the Field — laptop serial logger.

Reads newline-terminated messages from the Arduino Uno (115200 baud)
and appends each one to a text file with a timestamp.

Usage:
    python3 tools/serial_logger.py                    # auto-detect port
    python3 tools/serial_logger.py --port /dev/ttyUSB0
    python3 tools/serial_logger.py --log field_test_1.txt

Notes:
  * Close the Arduino Serial Monitor first — only one program can use the port.
  * Opening the port resets the Uno; it will print READY after ~1-2 s.
  * If you get a permission error, add yourself to the dialout group:
        sudo usermod -aG dialout $USER
    then log out and back in.
"""

import argparse
import datetime
import sys
import time

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    sys.exit(
        "pyserial is missing. Install it with:\n"
        "    pip install pyserial\n"
        "or\n"
        "    sudo apt install python3-serial"
    )

BAUD = 115200
KNOWN_VIDS = {0x1A86, 0x2341, 0x2A03, 0x0403}  # CH340, Arduino, FTDI


def pick_port():
    """Return the most likely Uno serial port, or None.

    Only USB serial ports are considered — /dev/ttyS* are built-in
    motherboard ports and are never the Arduino.
    """
    ports = list(list_ports.comports())

    # 1) known USB-serial chips (CH340, Arduino, FTDI)
    for p in ports:
        if p.vid in KNOWN_VIDS:
            return p.device

    # 2) any USB CDC/ACM or USB-serial device
    for p in ports:
        dev = p.device or ""
        if dev.startswith("/dev/ttyUSB") or dev.startswith("/dev/ttyACM") or dev.startswith("COM"):
            return dev

    return None


def list_serial_ports():
    ports = list(list_ports.comports())
    if not ports:
        print("No serial ports detected at all.")
        return
    print(f"{'device':<20} description")
    for p in ports:
        print(f"{p.device:<20} {p.description}")


def main():
    ap = argparse.ArgumentParser(description="Log Arduino serial messages to a text file")
    ap.add_argument("--port", help="serial port, e.g. /dev/ttyUSB0 or COM3")
    ap.add_argument("--log", default="motion_log.txt", help="output file (default: motion_log.txt)")
    ap.add_argument("--baud", type=int, default=BAUD)
    ap.add_argument("--list", action="store_true", help="list serial ports and exit")
    args = ap.parse_args()

    if args.list:
        list_serial_ports()
        return

    port = args.port or pick_port()
    if not port:
        print("No USB serial port found. Detected ports:")
        list_serial_ports()
        sys.exit(
            "\nPlug in the Uno with a DATA USB cable, then check:\n"
            "    ls /dev/ttyUSB* /dev/ttyACM*\n"
            "    lsusb | grep -i -E 'ch340|arduino|1a86'"
        )

    print(f"Opening {port} at {args.baud} baud")
    print(f"Logging to {args.log}")
    print("Press Ctrl+C to stop.\n")

    try:
        ser = serial.Serial(port, args.baud, timeout=1)
    except serial.SerialException as e:
        if "permission" in str(e).lower() or "denied" in str(e).lower():
            sys.exit(
                f"Cannot open {port}: permission denied.\n"
                "Add yourself to the serial group, then log out and back in:\n"
                "    sudo usermod -aG dialout $USER\n"
                "Quick test in this shell without re-login:\n"
                "    newgrp dialout\n"
                "then run the script again."
            )
        sys.exit(f"Cannot open {port}: {e}")

    time.sleep(2)  # the Uno resets when the port opens; wait for READY

    started = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(args.log, "a", encoding="utf-8") as f:
        if f.tell() == 0:
            f.write("# Sentinels of the Field — serial log\n")
            f.write(f"# started {started} on {port}\n")
            f.flush()

        try:
            while True:
                raw = ser.readline()
                if not raw:
                    continue

                line = raw.decode("utf-8", errors="replace").strip()
                if not line:
                    continue

                ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                entry = f"[{ts}] {line}"
                print(entry, flush=True)
                f.write(entry + "\n")
                f.flush()

        except KeyboardInterrupt:
            print("\nStopped.")
        except (serial.SerialException, OSError) as e:
            print(f"\nSerial port error: {e}")
        finally:
            ser.close()


if __name__ == "__main__":
    main()
