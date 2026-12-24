#!/usr/bin/env python3
"""Apply the RHCSA PTY dependency fix to a copy of the distributed VM."""
import json
import os
from pathlib import Path
import re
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


def patch_security_setup(setup):
    if "/run/edutime-firewalld-initialized" in setup:
        return setup
    for command in ("getenforce", "setenforce", "semanage", "restorecon", "setsebool", "firewall-cmd"):
        setup = re.sub(r"(?ms)^__install_shim " + re.escape(command) + r" '#!/bin/bash\n.*?'\n", "", setup, count=1)
    signature = "__install_container_shim systemctl '#!/bin/bash\n"
    if signature not in setup:
        raise RuntimeError("Unexpected systemctl setup")
    dispatch = """for argument in "$@"; do
  case "$argument" in
    firewalld|firewalld.service) exec /usr/local/bin/edutime-firewalld "$@" ;;
  esac
done
"""
    initialize = """if [ ! -e /run/edutime-firewalld-initialized ]; then
  /usr/local/bin/edutime-firewalld start && touch /run/edutime-firewalld-initialized
fi
"""
    return setup.replace(signature, initialize + signature + dispatch, 1)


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

    guest_dir = "/opt/edutime-tasks"
    rpm_dir = f"{guest_dir}/security-rpms"
    directories.add(rpm_dir)
    rpms = sorted((work / "security-rpms").glob("*.rpm"))
    if not rpms:
        raise RuntimeError("Offline security packages missing")
    files.extend((rpm, f"{rpm_dir}/{rpm.name}") for rpm in rpms)
    repodata = work / "security-rpms" / "repodata"
    if not (repodata / "repomd.xml").is_file():
        raise RuntimeError("Offline security repository metadata missing")
    directories.add(f"{rpm_dir}/repodata")
    files.extend((item, f"{rpm_dir}/repodata/{item.name}") for item in sorted(repodata.iterdir()) if item.is_file())
    for name in ("install-rhcsa-security-tools.sh", "rhcsa-firewalld-service.sh", "rhcsa-zshrc", "powerlevel10k.tar.gz"):
        files.append((work / name, f"{guest_dir}/{name}"))
    security_config = work / "security-tools.conf"
    image_env = work / "security-image.env"
    image_env.write_text("TASK_SANDBOX_IMAGE=exam-task-sandbox:security-tools-v4\n", encoding="utf-8")
    files.append((image_env, f"{guest_dir}/security-image.env"))
    security_config.write_text(
        "[Service]\n"
        f"EnvironmentFile={guest_dir}/security-image.env\n"
        f"ExecStartPre=/bin/bash {guest_dir}/install-rhcsa-security-tools.sh\n"
        "TimeoutStartSec=900\n"
        "StandardOutput=journal+console\n"
        "StandardError=journal+console\n",
        encoding="utf-8",
    )
    files.append((security_config, "/etc/systemd/system/edutime-tasks.service.d/security-tools.conf"))

    setup_path = f"{guest_dir}/task_setup_scripts.py"
    setup = patch_security_setup(debugfs(partition, f"cat {setup_path}", capture=True).decode("utf-8"))
    setup_file = work / "task_setup_scripts.py"
    compile(setup, str(setup_file), "exec")
    setup_file.write_text(setup, encoding="utf-8")
    files.append((setup_file, setup_path))

    service_path = f"{guest_dir}/task_docker_service.py"
    service_source = debugfs(partition, f"cat {service_path}", capture=True).decode("utf-8")
    pty_shell = 'target_cname,\n                "/bin/bash",'
    zsh_shell = 'target_cname,\n                "/bin/zsh" if EDU_TRACK == "rhcsa" else "/bin/bash",'
    if zsh_shell not in service_source:
        if pty_shell not in service_source:
            raise RuntimeError("Unexpected RHCSA PTY shell")
        service_source = service_source.replace(pty_shell, zsh_shell, 1)
    shell_env = '                "-e", "SHELL=/bin/zsh" if EDU_TRACK == "rhcsa" else "SHELL=/bin/bash",\n'
    if shell_env not in service_source:
        service_source = service_source.replace(
            '                "-w", shell_cwd if os.path.isabs(shell_cwd) else "/root",\n',
            shell_env + '                "-w", shell_cwd if os.path.isabs(shell_cwd) else "/root",\n',
            1,
        )
    service_file = work / "task_docker_service.py"
    compile(service_source, str(service_file), "exec")
    service_file.write_text(service_source, encoding="utf-8")
    files.append((service_file, service_path))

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

