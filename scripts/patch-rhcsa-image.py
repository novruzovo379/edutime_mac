#!/usr/bin/env python3
"""Apply the RHCSA PTY dependency fix to a copy of the distributed VM."""
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile

CHUNK = 4 * 1024 * 1024
VENDOR = "/opt/edutime-tasks/vendor-pty-v15"
DROPIN = "/etc/systemd/system/edutime-tasks.service.d/pty-python.conf"
WHEEL = "websockets-15.0.1-py3-none-any.whl"


def run(*args, capture=False):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE if capture else None).stdout


def debugfs(partition, command, write=False, capture=False):
    args = ["debugfs", "-w"] if write else ["debugfs"]
    return run(*args, "-R", command, str(partition), capture=capture)


def partition_range(raw):
    table = json.loads(run("sfdisk", "--json", str(raw), capture=True))["partitiontable"]
    sector_size = table.get("sectorsize", 512)
    with raw.open("rb") as disk:
        for part in table["partitions"]:
            offset = part["start"] * sector_size
            disk.seek(offset + 1080)
            if disk.read(2) == b"\x53\xef":
                return offset, part["size"] * sector_size
    raise RuntimeError("No ext4 partition found")


def extract_partition(raw, partition, offset, size):
    with raw.open("rb") as disk, partition.open("wb") as dest:
        disk.seek(offset)
        remaining = size
        while remaining:
            data = disk.read(min(CHUNK, remaining))
            if not data:
                raise RuntimeError("Incomplete VM partition")
            if data.count(0) == len(data):
                dest.seek(len(data), os.SEEK_CUR)
            else:
                dest.write(data)
            remaining -= len(data)
        dest.truncate(size)


def merge_partition(raw, partition, offset, size):
    with raw.open("r+b") as disk, partition.open("rb") as source:
        disk.seek(offset)
        remaining = size
        while remaining:
            data = source.read(min(CHUNK, remaining))
            if not data:
                raise RuntimeError("Incomplete patched partition")
            if disk.read(len(data)) != data:
                disk.seek(-len(data), os.SEEK_CUR)
                disk.write(data)
            remaining -= len(data)


def patch(work):
    raw = work / "vm.raw"
    partition = work / "root.ext4"
    offset, size = partition_range(raw)
    extract_partition(raw, partition, offset, size)
    result = subprocess.run(["e2fsck", "-p", str(partition)]).returncode
    if result not in (0, 1, 2):
        raise RuntimeError(f"Guest filesystem check failed: {result}")
    service = debugfs(partition, "cat /etc/systemd/system/edutime-tasks.service", capture=True)
    if b"/opt/edutime-tasks/task_docker_service.py" not in service:
        raise RuntimeError("Unexpected RHCSA PTY service")
    if not debugfs(partition, "cat /opt/edutime-tasks/task_docker_service.py", capture=True):
        raise RuntimeError("PTY service source missing")

    vendor = work / "vendor"
    vendor.mkdir()
    with zipfile.ZipFile(work / WHEEL) as archive:
        archive.extractall(vendor)
    files = [(source, f"{VENDOR}/{source.relative_to(vendor).as_posix()}") for source in sorted(vendor.rglob("*")) if source.is_file()]
    config = work / "pty-python.conf"
    config.write_text(f"[Service]\nEnvironment=PYTHONPATH={VENDOR}\n", encoding="utf-8")
    files.append((config, DROPIN))
    directories = {VENDOR, DROPIN.rsplit("/", 1)[0]}
    directories.update(f"{VENDOR}/{directory.relative_to(vendor).as_posix()}" for directory in vendor.rglob("*") if directory.is_dir())

    commands = work / "debugfs.commands"
    with commands.open("w", encoding="utf-8") as script:
        for directory in sorted(directories, key=lambda item: (item.count("/"), item)):
            script.write(f"mkdir {directory}\n")
        for source, target in files:
            script.write(f"rm {target}\n")
            script.write(f"write {source} {target}\n")
    run("debugfs", "-w", "-f", str(commands), str(partition))
    for source, target in files:
        if debugfs(partition, f"cat {target}", capture=True) != source.read_bytes():
            raise RuntimeError(f"Guest file verification failed: {target}")
    run("e2fsck", "-f", "-n", str(partition))
    merge_partition(raw, partition, offset, size)
    print("Verified RHCSA PTY dependency and systemd drop-in")


if __name__ == "__main__":
    patch(Path(sys.argv[1]).resolve())

