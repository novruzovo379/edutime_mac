#!/bin/bash
# probe.sh <cks|cka|rhcsa|k8s> : start the published disk with the app's own machine settings and ask the same ports the app asks
V=$1; W=/work; mkdir -p $W; case $V in cks) U=cks-exam-slim-v1;; cka) U=cka-exam-slim-v1;; rhcsa) U=exam-tasks-rhcsa-tools-v7;; k8s) U=exam-tasks-k8s;; esac
rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL & apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd python3-websockets >/dev/null 2>&1; wait
curl -sf --retry 3 https://cdn.edutime.az/labs/$U.qcow2.zst | zstd -dcq --long=31 > $W/b.qcow2; ls -l $W/b.qcow2
if [ $2 = host ]; then case $V in rhcsa|k8s) modprobe nbd max_part=16; qemu-nbd -r -c /dev/nbd0 $W/b.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; lsblk -no NAME,SIZE,FSTYPE,LABEL /dev/nbd0; mkdir -p $W/m
  for p in /dev/nbd0p*; do mount -o ro $p $W/m 2>/dev/null || mount -o ro,norecovery $p $W/m 2>/dev/null || continue; [ -f $W/m/etc/os-release ] && { echo "disk system: $(grep PRETTY $W/m/etc/os-release)"; ls $W/m/opt $W/m/root 2>/dev/null | head -30
    for f in $(grep -rlE '5056|lessonId' $W/m/opt $W/m/root $W/m/usr/local --include=*.py --include=*.js --include=*.sh 2>/dev/null | head -6); do echo "agent file ${f#$W/m}"; grep -nE "ubuntu|rocky|distro|podman run|docker run|docker exec|podman exec|chroot|nspawn|SANDBOX_IMAGE|image *=" $f | cut -c1-210 | head -40; done; }; umount $W/m; done; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1;; esac; fi
cat > $W/term.py <<'P'
import asyncio,sys,urllib.parse
async def main(lesson,extra):
    import websockets
    u='ws://127.0.0.1:5056/?token=sbx_probe1&lessonId='+lesson+extra
    try:
        async with websockets.connect(u,open_timeout=8) as s:
            await asyncio.sleep(3); await s.send("echo; grep PRETTY_NAME /etc/os-release; id -un; uname -r; echo 'EDU_''END'\r"); o=''
            try:
                while 'EDU_END' not in o: m=await asyncio.wait_for(s.recv(),20); o+=m if isinstance(m,str) else m.decode('utf8','replace')
            except Exception as e: o+=' ['+type(e).__name__+']'
            print('   terminal',lesson,extra,'->',repr(o[-420:]))
    except Exception as e: print('   terminal',lesson,extra,'-> no connection',type(e).__name__,str(e)[:90])
asyncio.run(main(sys.argv[1],sys.argv[2] if len(sys.argv)>2 else ''))
P
g() { echo "  $1 -> $(curl -s -m 4 -w ' [%{http_code}]' http://127.0.0.1:$1 | tr '\n' ' ' | cut -c1-330)"; }
for run in $2; do cpu=Nehalem; [ $run = host ] && cpu=host; m=6144; c=4; case $V in rhcsa|k8s) m=3072; c=2;; esac
  echo "=== $V cpu=$cpu ram=$m"; qemu-img create -q -f qcow2 -F qcow2 -b $W/b.qcow2 $W/vm.qcow2; T0=$(date +%s)
  qemu-system-x86_64 -machine pc,hpet=off -m $m -smp $c -accel kvm -cpu $cpu -drive file=$W/vm.qcow2,format=qcow2,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:5055-:5055,hostfwd=tcp:127.0.0.1:5056-:5056,hostfwd=tcp:127.0.0.1:8088-:80 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log & P=$!
  a=; b=; L=240; while [ $(( $(date +%s)-T0 )) -lt $L ]; do kill -0 $P 2>/dev/null || { echo "  QEMU stopped"; break; }
    case $V in cks|cka) [ -z "$a" ] && curl -s -m 2 http://127.0.0.1:8088/ | grep -qi '<html\|<!doctype' && { a=1; echo "  page $(( $(date +%s)-T0 ))s"; }
       [ -z "$b" ] && curl -s -m 2 "http://127.0.0.1:5055/status?examId=$V" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" 2>/dev/null && { b=1; echo "  agent ready (what the app waits for) $(( $(date +%s)-T0 ))s"; }; [ "$a$b" = 11 ] && break;;
     *) curl -s -m 2 http://127.0.0.1:5055/health | grep -q '"ok": *true' && { echo "  health $(( $(date +%s)-T0 ))s"; break; };; esac; sleep 1; done
  [ "$V$b" = cks ] || [ "$V$b" = cka ] && echo "  NOT READY FOR THE APP within ${L}s"
  g 5055/health; case $V in cks|cka) g "5055/status?examId=$V"; tail -c 1500 $W/serial.log | tr -d '\r' | tail -8 | cut -c1-160;; esac
  for l in rhcsa-1 docker-1 cka-1; do timeout 45 python3 $W/term.py $l; done; [ $V = k8s ] && timeout 60 python3 $W/term.py docker-1 '&distro=ubuntu'
  kill $P; wait $P 2>/dev/null; rm -f $W/vm.qcow2; done
