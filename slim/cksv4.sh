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
  systemd-run -q --scope -p CPUQuota=${Q:-400}% qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio$IO -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
appready() { curl -s -m 2 "http://127.0.0.1:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/ | grep -q 200; }
podsok() { vm 'docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers' | awk '$1!="clever-cactus"{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed") b=1; n++} END{exit b||n<10}'; }
profile() { vm 'systemd-analyze; systemd-analyze blame --no-pager | head -14; journalctl -b -u cks-sim-boot.service -o short-monotonic --no-pager | tail -12 | cut -c1-160; docker logs -t cks-sim-k8s-env-1 2>&1 | grep -v "level=" | tail -14 | cut -c1-170; cat /proc/uptime; docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath="{range .items[*]}{.status.conditions[?(@.type==\"Ready\")].lastTransitionTime} {.status.containerStatuses[0].state.running.startedAt} {.metadata.name}{\"\\n\"}{end}" | sort' > $W/o/profile-$1.txt 2>&1; }
boot() { # boot <disk> <label> <processor share>: a clean start, the way the app does it
  Q=$3; echo "== $2, processor $3%"; mk_vm $1; start_vm; if until_ok "READY FOR THE APP" ${RL:-300} appready; then echo "$2 $3 $(el)" >> $W/o/times.txt; else bad "$2 not ready"; diag > $W/o/diag-$2.txt 2>&1; fi; until_ok "all Pods run" 300 podsok || { bad "pods $2"; diag >> $W/o/diag-$2.txt 2>&1; }; profile $2-$3; }
diag() { # what the machine is doing, for a step that takes too long
  local k=$W/key p=2222; [ -n "$(ls $W/build-cks.*/pid 2>/dev/null)" ] && { k=$(ls $W/build-cks.*/key); p=2299; }
  timeout 50 ssh -i $k -p $p -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 'bash -s' <<'IN'
uptime; df -m / | tail -1; free -m | sed -n 2p; ps -eo etimes,args --sort=-etimes | grep -E 'docker exec|apt-get|dpkg|kubectl|crictl|ctr |setup.sh|fixups|cks-k8s' | grep -v grep | tail -15 | cut -c1-260
systemctl show -p SubState cks-sim-boot.service; journalctl -b -u cks-sim-boot.service --no-pager | tail -12 | cut -c1-260
E=cks-sim-k8s-env-1; docker ps -a --format '{{.Names}} {{.Status}}'; docker logs --tail 25 $E 2>&1 | cut -c1-260; docker exec $E docker ps -a --format '{{.Names}} {{.Status}}'; echo '-- start of sim-control-plane'; docker exec $E docker logs --tail 25 sim-control-plane 2>&1 | cut -c1-300
K="timeout 15 docker exec $E kubectl --kubeconfig=/shared/kubeconfig --request-timeout=10s"; $K get nodes -o wide; $K get pods -A -o wide | grep -vE ' (Running|Completed) ' | cut -c1-200; $K get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -12 | cut -c1-300
for n in sim-control-plane compute-0; do echo "-- kubelet $n"; docker exec $E docker exec $n journalctl -u kubelet -n 8 --no-pager | cut -c1-320; done
docker exec $E docker exec sim-control-plane crictl ps -a | head -14 | cut -c1-200
for c in kube-apiserver etcd kube-controller-manager; do for i in $(docker exec $E docker exec sim-control-plane crictl ps -a -q --name "^$c\$" | head -2); do echo "-- $c $i"; docker exec $E docker exec sim-control-plane crictl logs --tail 14 $i 2>&1 | cut -c1-330; done; done
IN
}
live() { # every minute the locked output goes to its own branch, so a slow step is seen while it runs
  local d=$W/live k=$W/lk; rm -rf $d; mkdir -p $d; cd $d; git init -q
  while sleep 60; do mkdir -p $W/lo; cp $W/o/*.txt $W/lo/ 2>/dev/null; diag > $W/lo/diag-now.txt 2>&1; openssl rand -hex 32 > $k
    tar -C $W/lo -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$k -out $d/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $k -out $d/key.enc; date -u +%T > $d/result.txt; rm -f $k
    git add .; git -c user.name=ci -c user.email=ci@localhost commit -qm "live ${GITHUB_SHA::7} $(date -u +%T)"; timeout 50 git push -qf "$PUSH_URL" HEAD:refs/heads/x86-slim-cksv4-live; done; }
state() { vm 'cat > /root/state.sh' < $P/state.sh; vm 'bash /root/state.sh 2>&1' > $W/o/state-$1.txt; echo "  state $1: $(wc -l < $W/o/state-$1.txt) lines"; }
questions() { vm true || { bad "cannot enter the machine: $1"; return; }; vm 'cat > /root/t4.sh' < $P/t4.sh; log "questions: $1 ($2)"; vm "bash /root/t4.sh $2" > $W/o/questions-$1.txt 2>&1 && echo "  $1 passed" || bad "questions $1"; grep -cE '^>>> OK' $W/o/questions-$1.txt | sed 's/^/  as expected: /'; grep -cE '^>>> BAD' $W/o/questions-$1.txt | sed 's/^/  not as expected: /'; }
reset() { t=$(date +%s); vm "timeout 900 bash /opt/cks-simulator/pristine_reset.sh > /root/reset.log 2>&1; echo reset exit \$?"; echo "  reset took $(( $(date +%s)-t ))s"; T0=$(date +%s.%N); until_ok "nodes after reset" 300 nodes || bad reset; until_ok "all Pods run after reset" 400 podsok || { bad "pods after reset"; vm "docker exec cks-sim-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A -o wide" | cut -c1-150; }; }
round() { # round <disk> <label>: everything a student and the grader do
  boot $1 $2 400; state $2-start; questions $2-first full; reset; state $2-reset; questions $2-after-reset full; stop_vm; }
D=$W/cks-exam-slim-v5.qcow2; rm -f $W/o/times.txt $W/o/*.txt; touch $W/o/times.txt
case $WHAT in
old) for q in 45 400; do boot $W/cks-tools-v3.qcow2 old $q; stop_vm; done;;   # 45% of one processor: as slow as the laptop of the report
new) [ "$UPLOAD" = yes ] || export QUICK=1; log build; (live) >/dev/null 2>&1 & LIVE=$!; timeout -k 30 1500 bash $P/scripts/build-cks-disk.sh $W/cks-tools-v3.qcow2 $D $P/changes > $W/o/build.txt 2>&1 || { bad build; diag > $W/o/diag-build.txt 2>&1; }; grep -E '^\[|STOPPED|not |golden' $W/o/build.txt | cut -c1-200
  [ $FAIL = 0 ] && for q in 400; do boot $D new $q; stop_vm; done; ls -l $D $D.zst | awk '{print $5,$9}'; sha256sum $D.zst; [ $FAIL = 0 ] && touch $W/built; kill $LIVE 2>/dev/null;;
ioold) # the published disk on a slow hard disk
  curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v3.qcow2.zst | zstd -dcq --long=31 > $W/v3.qcow2; RL=900; for i in "30 300" "15 150"; do set -- $i; IO=",throttling.bps-total=$(( $1 * 1000000 )),throttling.iops-total=$2"; boot $W/v3.qcow2 v3-$1MB 400; stop_vm; done;;
ionew) export QUICK=1; log build; timeout -k 30 1500 bash $P/scripts/build-cks-disk.sh $W/cks-tools-v3.qcow2 $D $P/changes > $W/o/build.txt 2>&1 || bad build; grep -E '^\[|STOPPED|not ' $W/o/build.txt | cut -c1-200
  RL=900; [ $FAIL = 0 ] && for i in "30 300" "15 150" "30 300"; do set -- $i; IO=",throttling.bps-total=$(( $1 * 1000000 )),throttling.iops-total=$2"; boot $D new-$1MB 400; stop_vm; done;;
boots*) export QUICK=1; log build; timeout -k 30 1500 bash $P/scripts/build-cks-disk.sh $W/cks-tools-v3.qcow2 $D $P/changes > $W/o/build.txt 2>&1 || bad build; grep -E '^\[|STOPPED|not ' $W/o/build.txt | cut -c1-200
  # the same disk again and again: does the cluster come up every time, also on a slow computer?
  [ $FAIL = 0 ] && for i in 1 2 3 4 5 6; do q=400; [ $((i % 4)) = 0 ] && q=130; RL=170; boot $D run$i $q; stop_vm; done;;
questions) [ -f $W/built ] || { echo "no disk"; exit 1; }; round $D new; [ $FAIL = 0 ] && touch $W/passed;;
esac
echo "seconds until the app opens the exam (disk, processor %, seconds):"; cat $W/o/times.txt
openssl rand -hex 32 > $W/k; tar -C $W/o -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; chmod -R a+rX $W; chmod 600 $W/key
[ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done
