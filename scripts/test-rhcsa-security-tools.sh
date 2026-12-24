#!/bin/bash
set -euo pipefail
disk=$1
log=$2
qemu-system-x86_64 -machine pc -accel tcg,thread=multi -cpu Nehalem \
    -m 2048 -smp 2 -drive "file=$disk,format=qcow2,if=virtio" \
    -netdev user,id=net0,restrict=on,hostfwd=tcp:127.0.0.1:15055-:5055,hostfwd=tcp:127.0.0.1:15056-:5056 \
    -device virtio-net-pci,netdev=net0 -display none -serial stdio \
    -qmp "unix:$log.qmp,server=on,wait=off" >"$log" 2>&1 &
vm=$!
trap 'kill "$vm" 2>/dev/null || true; wait "$vm" 2>/dev/null || true' EXIT

python3 - "$log.qmp" "$log" <<'PY'
import json
import asyncio
import socket
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen
import websockets

base = "http://127.0.0.1:15055"
deadline = time.monotonic() + 900
while time.monotonic() < deadline:
    if "The operation would result in broken dependencies" in Path(sys.argv[2]).read_text(errors="replace"):
        raise RuntimeError("Offline RPM dependency resolution failed")
    try:
        with urlopen(base + "/health", timeout=5) as response:
            if json.load(response).get("wsListening"):
                break
    except Exception:
        pass
    time.sleep(5)
else:
    raise RuntimeError("RHCSA guest did not become ready")

def check(lesson, command):
    body = json.dumps({"token": "security-release-test", "lessonId": lesson, "command": command}).encode()
    req = Request(base + "/tasks/exec", body, {"Content-Type": "application/json"})
    with urlopen(req, timeout=180) as response:
        result = json.load(response)
    print(lesson, result.get("output"), flush=True)
    if result.get("exitCode") != 0:
        raise RuntimeError(f"{lesson} security command failed: {result}")

check("rhcsa-1", 'set -e; for cmd in firewall-cmd firewalld getenforce sestatus setenforce semanage restorecon getsebool setsebool; do rpm -qf "$(command -v "$cmd")"; done')
check("rhcsa-11", "set -e; systemctl start firewalld; firewall-cmd --state; firewall-cmd --add-port=8443/tcp; firewall-cmd --query-port=8443/tcp; firewall-cmd --remove-port=8443/tcp")
check("rhcsa-12", "set -e; getenforce; sestatus; semanage --help >/dev/null")

async def check_prompt():
    async with websockets.connect("ws://127.0.0.1:15056/?token=security-release-test&lessonId=rhcsa-1") as ws:
        await ws.send("(( $+functions[p10k] )) && printf '%s%s\\n' 'EDU_' 'ZSH_READY'\r")
        output = ""
        while "EDU_ZSH_READY" not in output:
            output = (output + await asyncio.wait_for(ws.recv(), 30))[-8000:]
        print("Powerlevel10k interactive prompt: PASS", flush=True)

asyncio.run(asyncio.wait_for(check_prompt(), 60))

cleanup = Request(base + "/tasks/stop", json.dumps({"token": "security-release-test", "lessonId": "rhcsa-1"}).encode(), {"Content-Type": "application/json"})
with urlopen(cleanup, timeout=120) as response:
    if not json.load(response).get("ok"):
        raise RuntimeError("Test container cleanup failed")
with socket.socket(socket.AF_UNIX) as monitor:
    monitor.connect(sys.argv[1])
    with monitor.makefile("rwb") as stream:
        stream.readline()
        stream.write(b'{"execute":"qmp_capabilities"}\n')
        stream.flush()
        stream.readline()
        stream.write(b'{"execute":"system_powerdown"}\n')
        stream.flush()
        stream.readline()
PY
for attempt in {1..120}; do
    if ! kill -0 "$vm" 2>/dev/null; then
        wait "$vm"
        trap - EXIT
        exit 0
    fi
    sleep 1
done
echo "RHCSA guest did not shut down cleanly" >&2
exit 1
