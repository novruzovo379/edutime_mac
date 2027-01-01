#!/bin/bash
# cksv4.sh <old|new> : old = the published CKS disk as it is; new = build the disk again with everything inside and test it.
# The files and the tests are locked with a file of the disk itself; the output leaves encrypted.
WHAT=$1; T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; P=$W/p; mkdir -p $P $W/o
S=$W/cks-exam.qcow2; [ $WHAT = questions ] || { prepare_host; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq zerofree >/dev/null 2>&1; }
if [ $WHAT != questions ]; then
log "download small disk"; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 > $S; [ $(stat -c %s $S) = 19322109952 ] || { echo "wrong disk size"; exit 1; }
qemu-nbd -r -c /dev/nbd0 $S; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount -o ro,noload /dev/nbd0p1 $W/m
K=$(sha256sum < $W/m/opt/cks-simulator/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cksv4.enc | tar -xz -C $P || { echo "cannot open the payload"; exit 1; }
mv $P/cks-tools-v3.qcow2 $W/; . $P/settings; cd $W; qemu-img check $W/cks-tools-v3.qcow2 | head -1
else . $P/settings; cd $W; chmod 600 $W/key; fi
start_vm() { # same devices as the Windows app; Q = share of the processor in percent (400 = all four)
  sync; echo 3 > /proc/sys/vm/drop_caches; T0=$(date +%s.%N); systemctl reset-failed 2>/dev/null
  systemd-run -q --scope -p CPUQuota=${Q:-400}% qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
appready() { curl -s -m 2 "http://127.0.0.1:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/ | grep -q 200; }
podsok() { vm 'docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers' | awk '$1!="clever-cactus"{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed") b=1; n++} END{exit b||n<10}'; }
profile() { vm 'systemd-analyze; systemd-analyze blame --no-pager | head -14; journalctl -b -u cks-sim-boot.service -o short-monotonic --no-pager | tail -12 | cut -c1-160; docker logs -t cks-sim-k8s-env-1 2>&1 | grep -v "level=" | tail -14 | cut -c1-170; cat /proc/uptime; docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath="{range .items[*]}{.status.conditions[?(@.type==\"Ready\")].lastTransitionTime} {.status.containerStatuses[0].state.running.startedAt} {.metadata.name}{\"\\n\"}{end}" | sort' > $W/o/profile-$1.txt 2>&1; }
boot() { # boot <disk> <label> <processor share>: a clean start, the way the app does it
  Q=$3; echo "== $2, processor $3%"; mk_vm $1; start_vm; if until_ok "READY FOR THE APP" 1500 appready; then echo "$2 $3 $(el)" >> $W/o/times.txt; else bad "$2 not ready"; fi; until_ok "all Pods run" 2000 podsok; profile $2-$3; }
state() { vm 'cat > /root/state.sh' < $P/state.sh; vm 'bash /root/state.sh 2>&1' > $W/o/state-$1.txt; echo "  state $1: $(wc -l < $W/o/state-$1.txt) lines"; }
questions() { vm true || { bad "cannot enter the machine: $1"; return; }; vm 'cat > /root/t4.sh' < $P/t4.sh; log "questions: $1 ($2)"; vm "bash /root/t4.sh $2" > $W/o/questions-$1.txt 2>&1 && echo "  $1 passed" || bad "questions $1"; grep -cE '^>>> OK' $W/o/questions-$1.txt | sed 's/^/  as expected: /'; grep -cE '^>>> BAD' $W/o/questions-$1.txt | sed 's/^/  not as expected: /'; }
reset() { t=$(date +%s); vm "timeout 900 bash /opt/cks-simulator/pristine_reset.sh > /root/reset.log 2>&1; echo reset exit \$?"; echo "  reset took $(( $(date +%s)-t ))s"; T0=$(date +%s.%N); until_ok "nodes after reset" 300 nodes || bad reset; until_ok "all Pods run after reset" 400 podsok || { bad "pods after reset"; vm "docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A -o wide" | cut -c1-150; }; }
round() { # round <disk> <label>: everything a student and the grader do
  boot $1 $2 400; state $2-start; questions $2-first full; reset; state $2-reset; questions $2-after-reset full; stop_vm; }
D=$W/cks-exam-slim-v4.qcow2; rm -f $W/o/times.txt $W/o/*.txt; touch $W/o/times.txt
case $WHAT in
old) for q in 45 400; do boot $W/cks-tools-v3.qcow2 old $q; stop_vm; done;;   # 45% of one processor: as slow as the laptop of the report
new) log build; bash $P/scripts/build-cks-disk.sh $W/cks-tools-v3.qcow2 $D $P/changes > $W/o/build.txt 2>&1 || bad build; grep -E '^\[|STOPPED|not |golden' $W/o/build.txt | cut -c1-200
  [ $FAIL = 0 ] && for q in 400; do boot $D new $q; stop_vm; done; ls -l $D $D.zst | awk '{print $5,$9}'; sha256sum $D.zst; [ $FAIL = 0 ] && touch $W/built;;
questions) [ -f $W/built ] || { echo "no disk"; exit 1; }; round $D new; [ $FAIL = 0 ] && touch $W/passed;;
esac
echo "seconds until the app opens the exam (disk, processor %, seconds):"; cat $W/o/times.txt
openssl rand -hex 32 > $W/k; tar -C $W/o -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; chmod -R a+rX $W; chmod 600 $W/key
[ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done
