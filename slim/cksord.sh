#!/bin/bash
# cksord.sh <wait|fast|vim|backup> <processor share> [slim-vN]: the published CKS disk, the questions in the order of the exam, every command timed
T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; P=$W/p; mkdir -p $P $W/o
S=$W/cks-exam.qcow2; V=${3:-slim-v6}; case $V in slim-v2) SIZE=19500171264;; slim-v3) SIZE=19424739328;; slim-v5) SIZE=21291663360;; *) SIZE=24238161920;; esac; prepare_host
log "download disk"; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-$V.qcow2.zst | zstd -dcq --long=31 > $S; [ $(stat -c %s $S) = $SIZE ] || { echo "wrong disk size"; exit 1; }
qemu-nbd -r -c /dev/nbd0 $S; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount -o ro,noload /dev/nbd0p1 $W/m
K=$(sha256sum < $W/m/opt/cks-simulator/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cksord.enc > $W/order.sh || { echo "cannot open the payload"; exit 1; }; cd $W
start_vm() { # same devices as the Windows app; Q = share of the processor in percent (400 = all four)
  sync; echo 3 > /proc/sys/vm/drop_caches; T0=$(date +%s.%N); systemctl reset-failed 2>/dev/null
  systemd-run -q --scope -p CPUQuota=${Q:-400}% qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
appready() { curl -s -m 2 "http://127.0.0.1:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/ | grep -q 200; }
podsok() { vm 'docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers' | awk '$1!="clever-cactus"{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed") b=1; n++} END{exit b||n<10}'; }
profile() { vm 'systemd-analyze; systemd-analyze blame --no-pager | head -14; journalctl -b -u cks-sim-boot.service -o short-monotonic --no-pager | tail -12 | cut -c1-160; docker logs -t cks-sim-k8s-env-1 2>&1 | grep -v "level=" | tail -14 | cut -c1-170; cat /proc/uptime; docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath="{range .items[*]}{.status.conditions[?(@.type==\"Ready\")].lastTransitionTime} {.status.containerStatuses[0].state.running.startedAt} {.metadata.name}{\"\\n\"}{end}" | sort' > $W/o/profile-$1.txt 2>&1; }
boot() { # boot <disk> <label> <processor share>: a clean start, the way the app does it
  Q=$3; echo "== $2, processor $3%"; mk_vm $1; start_vm; if until_ok "READY FOR THE APP" 1500 appready; then echo "$2 $3 $(el)" >> $W/o/times.txt; else bad "$2 not ready"; fi; until_ok "all Pods run" 2000 podsok; profile $2-$3; }
boot $S $V $2; vm 'cat > /root/order.sh' < $W/order.sh; vm "bash /root/order.sh $1" > $W/o/order.txt 2>&1; vm 'cat /root/order/sample.txt' > $W/o/sample.txt; grep -E "^>>>|^####|answers|without an answer|silent from|kubectl on|^  [0-9]+ x|machine:" $W/o/order.txt | cut -c1-200; stop_vm
openssl rand -hex 32 > $W/k; tar -C $W/o -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; chmod -R a+rX $W
grep -q "^>>> BAD" $W/o/order.txt && FAIL=1; [ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done
