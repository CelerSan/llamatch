"""Watches every packet leaving the containers of the end-to-end tests (step 71: no telemetry).

Llamatch and the fake servers share this container's network. Seen from the kernel, nothing is
missed: Python code, compiled libraries, name lookups. Each new destination is written once, as
a line of JSON, in results/network.jsonl; the last scenario (tests/securite.spec.ts) reads it.

Root only to open the socket: then it runs, and writes its file, as the developer."""

import json
import os
import socket
import struct
import sys
from pathlib import Path

ALL_PROTOCOLS = 0x0003
IPV4, IPV6 = 0x0800, 0x86DD
OUTGOING = 4  # PACKET_OUTGOING
TCP, UDP = 6, 17
SYN, ACK = 0x02, 0x10


def destination(protocol: int, packet: bytes) -> tuple[str, str, int] | None:
    """(tcp or udp, address, port) of a connection being opened or a datagram; None for
    anything else (answers to the browser, network housekeeping)."""
    if protocol == IPV4:
        kind, start = packet[9], (packet[0] & 0x0F) * 4
        address = socket.inet_ntop(socket.AF_INET, packet[16:20])
    elif protocol == IPV6:
        kind, start = packet[6], 40
        address = socket.inet_ntop(socket.AF_INET6, packet[24:40])
    else:
        return None
    if kind not in (TCP, UDP):
        return None
    (port,) = struct.unpack_from("!H", packet, start + 2)
    if kind == TCP and packet[start + 13] & (SYN | ACK) != SYN:
        return None
    return ("tcp" if kind == TCP else "udp"), address, port


def main() -> None:
    watch = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.ntohs(ALL_PROTOCOLS))
    os.setgid(int(os.environ["GID"]))
    os.setuid(int(os.environ["UID"]))
    seen = set()
    with Path(sys.argv[1]).open("w", buffering=1) as out:
        Path("/tmp/ready").touch()
        while True:
            packet, (_, protocol, direction, *_) = watch.recvfrom(65535)
            if direction != OUTGOING:
                continue
            found = destination(protocol, packet)
            if found and found not in seen:
                seen.add(found)
                kind, address, port = found
                out.write(json.dumps({"kind": kind, "address": address, "port": port}) + "\n")


if __name__ == "__main__":
    main()
