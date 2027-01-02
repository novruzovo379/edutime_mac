#!/bin/bash
# cks1wt.sh again: the disk of cks1w.sh switched off and on again, without internet, with the answers of the student in it
# cks1w.sh build | order <wait|fast> <processor share> | reset : the Windows CKS disk slim-v6 with a separate small cluster for the questions that stop the API server and with one control plane and one worker in the common one.
# build makes the disk, the others test it. The files are locked with a file of the disk itself, the disk goes from job to job locked with PASS.
WHAT=$1; Q=${3:-400}
T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; O=$W/o; P=$W/p; SIM=opt/cks-simulator; E=$NAME-k8s-env-1; rm -rf $P; mkdir -p $O $P; D=$W/cks-exam-slim-v7.qcow2
node() { vm "docker exec -i $E docker exec -i $*"; }
disk_open() { qemu-nbd -c /dev/nbd0 $1; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount /dev/nbd0p1 $W/m; }
disk_close() { umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; }
start_vm() { systemctl reset-failed 2>/dev/null; T0=$(date +%s.%N); systemd-run -q --scope -p CPUQuota=${Q}% qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio,discard=unmap -netdev user,id=n0${RES:-},hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
NN=2; [ $WHAT = build ] && NN=3; nodes() { [ "$(vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get nodes --no-headers" | grep -c ' Ready')" = $NN ]; }
podsok() { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers" | awk '$1!="clever-cactus"{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed") b=1; n++} END{exit b||n<10}'; }
steady() { nodes && podsok && sleep 20 && podsok && sleep 20 && podsok && sleep 20 && podsok; } # right after the start the cluster still shows the Pods of the time before the power off
settled() { vm bash -s < $P/settled.sh && sleep 15 && vm bash -s < $P/settled.sh; }
secure() { [ "$(vm "docker exec $E docker exec cks-secure kubectl --kubeconfig=/etc/kubernetes/admin.conf --request-timeout=4s get nodes --no-headers" | grep -cw Ready)" = 1 ]; }
appready() { curl -s -m 3 "http://127.0.0.1:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/ | grep -q 200; }
why() { vm "K='timeout 15 docker exec $E kubectl --kubeconfig=/shared/kubeconfig'; \$K get nodes; \$K get pods -A -o wide; \$K get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -30 | cut -c1-300" > $O/why-$1.txt 2>&1; }
questions() { log "questions: $1"; vm 'cat > /root/t4.sh' < $P/t4.sh; vm "bash /root/t4.sh full" > $O/questions-$1.txt 2>&1 || { bad "questions $1"; why "$1"; }; echo "  OK $(grep -cE '^>>> OK' $O/questions-$1.txt), BAD $(grep -cE '^>>> BAD' $O/questions-$1.txt)"; }
state() { vm 'cat > /root/state.sh' < $P/state.sh; vm 'bash /root/state.sh 2>&1' > $O/state-$1.txt; }
disk_build() {
  disk_open $W/disk.qcow2; AK=$W/authorized_keys; cp $W/m/root/.ssh/authorized_keys $AK 2>/dev/null || : > $AK; K=$(sha256sum < $W/m/$SIM/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); disk_close
  openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cks1w.enc | tar -xz -C $P || return 1
  log "start"; mk_vm $W/disk.qcow2; start_vm; until_ok "3 nodes Ready" 400 nodes || return 1; until_ok "all Pods run" 400 steady || { why first; return 1; }
  log "changed files"; tar -C $P/changes --owner=0 --group=0 -cf - . | vm "tar -C /$SIM --no-same-owner -xvf - | grep -v '/\$'; chmod 755 /$SIM/cks_sim_boot.sh /$SIM/tools/*.sh"
  vm "df -m / | tail -1; rm -f /$SIM/starter_files/vulnerable.yaml /$SIM/golden_master/starter_files/vulnerable.yaml; for c in cks-sim-desktop-1 cks-sim-instance-1-1 cks-sim-instance-2-1; do docker exec \$c rm -f /home/candidate/vulnerable.yaml /root/vulnerable.yaml; done"
  log "one control plane and one worker"; vm 'cat > /root/one.sh' < $P/one-worker.sh; vm "bash /root/one.sh; r=\$?; rm -f /root/one.sh; exit \$r" > $O/one-worker.txt 2>&1; r=$?; cut -c1-220 $O/one-worker.txt | tail -60; [ $r = 0 ] || return 1
  NN=2; T0=$(date +%s.%N); until_ok "all Pods run on two nodes" 600 settled || { why two; vm bash -s < $P/settled.sh; return 1; }; vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A -o wide --no-headers" | awk '{printf "  %-20s %-45s %-10s %s\n",$1,$2,$4,$(NF-2)}'
  log "the separate cluster"; vm "bash /$SIM/tools/secure-node.sh build; r=\$?; df -m / | tail -1; exit \$r" > $O/secure-build.txt 2>&1; r=$?; cut -c1-220 $O/secure-build.txt | tail -25; [ $r = 0 ] || return 1
  vm "docker stop -t 2 cks-sim-facilitator-1 >/dev/null; rm -rf /var/lib/docker/volumes/cks_sim_session/_data/* /var/lib/docker/volumes/cks_sim_state/_data/* /var/log/edutime-*.log; docker exec $E docker exec cks-secure systemctl stop kubelet; sync"
  log "golden etcd"; vm 'cat > /root/golden.sh' < $P/golden.sh; vm "bash /root/golden.sh; r=\$?; rm -f /root/golden.sh; exit \$r" || return 1
  log "power off"; stop_vm; disk_open $W/vm.qcow2; M=$W/m; if [ -s $AK ]; then cat $AK > $M/root/.ssh/authorized_keys; else rm -f $M/root/.ssh/authorized_keys; fi; [ -s $M/$SIM/golden_master/etcd/member/snap/db ] || return 1
  find $M/var/lib/docker/containers $M/var/lib/docker/volumes/cks_sim_dind/_data/containers -name '*-json.log*' -size +0 -exec truncate -s 0 {} +; rm -rf $M/var/log/journal/* $M/tmp/* $M/var/tmp/*; df -m $M | tail -1
  fstrim $M; umount $M; zerofree /dev/nbd0p1; e2fsck -fn /dev/nbd0p1 | tail -1; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 2; qemu-img convert -O qcow2 $W/vm.qcow2 $D && qemu-img check $D | head -1; rm -f $W/vm.qcow2 $W/disk.qcow2; log "built"; }
open_exam() { mk_vm $D; log "start: $1"; start_vm; until_ok "READY FOR THE APP" 900 appready && echo "$1 $Q% $(el)" >> $O/times.txt || { bad "start $1"; return 1; }; until_ok "the separate cluster is Ready" 900 secure || { bad "separate cluster"; vm "docker exec $E docker exec cks-secure sh -c 'crictl ps -a; journalctl -u kubelet -n 40 --no-pager'" > $O/why-secure-$1.txt 2>&1; }; until_ok "all Pods run and stay so" 900 steady || { bad "start $1"; why "$1"; return 1; }; vm 'free -m | sed -n 2p; docker stats --no-stream --format "{{.Name}} {{.MemUsage}} {{.CPUPerc}}" | head -3'; }
order() { vm 'cat > /root/order.sh' < $P/order.sh; vm "bash /root/order.sh $1" > $O/order-$2.txt 2>&1; vm 'cat /root/order/sample.txt' > $O/sample-$2.txt; grep -E "^>>>|^####|answers|without an answer|silent from|kubectl on|^  [0-9]+ x|machine:" $O/order-$2.txt | cut -c1-200; grep -q "^>>> BAD" $O/order-$2.txt && bad "questions $2"; grep -q "^result end" $O/order-$2.txt || bad "the test did not finish"; }
finish() { openssl rand -hex 32 > $W/k; tar -C $O -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k; chmod a+r $W/*.enc; [ $FAIL = 0 ] && { touch $W/passed; echo "ALL TESTS PASSED"; }; log done; sleep 1; }
prepare_host; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq zerofree >/dev/null 2>&1
if [ $WHAT = build ]; then
  log download; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v6.qcow2.zst | zstd -dcq --long=31 > $W/disk.qcow2; [ $(stat -c %s $W/disk.qcow2) = 24238161920 ] || { echo "wrong disk size"; exit 1; }
  if disk_build; then log archive; zstd -q -12 -T0 --long=31 -f $D -o $D.zst; zstd -dcq --long=31 $D.zst | cmp - $D || bad archive; echo "disk $(stat -c %s $D) bytes, archive $(stat -c %s $D.zst) bytes, sha256 $(sha256sum $D.zst | cut -d' ' -f1)"; openssl enc -aes-256-cbc -pbkdf2 -pass env:PASS -in $D.zst -out $W/disk.enc; rm $D.zst; else bad build; vm "docker exec $E docker ps -a" 2>/dev/null | cut -c1-200; fi
else
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:PASS -in $W/disk.enc | zstd -dcq --long=31 > $D || { echo "no disk"; exit 1; }; rm -f $W/disk.enc; qemu-nbd -r -c /dev/nbd0 $D; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount -o ro,noload /dev/nbd0p1 $W/m; K=$(sha256sum < $W/m/$SIM/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); disk_close
  openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cks1w.enc | tar -xz -C $P || { echo "cannot open the files"; exit 1; }
  case $WHAT in
  again) RES=,restrict=on; open_exam first || bad "first start"
    back() { # back <label>: the same machine is switched off and on again
      stop_vm; log "$1"; start_vm; until_ok "READY FOR THE APP" 400 appready || bad "$1: exam"; until_ok "the separate cluster is Ready" 400 secure || { bad "$1: separate cluster"; vm "docker exec $E docker exec cks-secure sh -c 'hostname; crictl ps -a; grep secure-port /etc/kubernetes/manifests/kube-apiserver.yaml; journalctl -u kubelet -n 40 --no-pager'" > $O/why-$n.txt 2>&1; }; n=$((n + 1)); until_ok "all Pods run" 600 steady || { bad "$1: Pods"; why "again$n"; }; }
    chk() { vm "docker exec -i -e KUBECONFIG=/home/candidate/.kube/config cks-sim-instance-1-1 timeout 110 bash /banks/cks-mock-01/q$1/validate.d/10_check.sh 2>&1 </dev/null | tail -1"; }
    answers() { local q o w=$1; shift; for q in "$@"; do o=$(chk $q); case $o in PASS*) echo ">>> OK   q$q $w";; *) echo ">>> BAD  q$q $w | $o"; bad "q$q $w";; esac; done; }
    n=1; back "the untouched exam, off and on"
    vm 'cat > /root/order.sh' < $P/order.sh; vm "bash /root/order.sh fast" > $O/order-first.txt 2>&1; grep -E "^>>> BAD|always had" $O/order-first.txt; grep -q "^>>> BAD" $O/order-first.txt && bad questions
    log "the student repairs the API server of question 2"; node cks-secure sed -i 's/--secure-port=abc/--secure-port=6443/' /etc/kubernetes/manifests/kube-apiserver.yaml; T0=$(date +%s.%N); until_ok "the separate cluster is Ready" 300 secure || bad "repaired"
    answers before 01 02 03 07 14 05 06 11; back "solved questions, off and on"; answers "after off and on" 01 02 03 07 14; for q in 05 06 11; do echo "  q$q after off and on: $(chk $q)"; done
    log "broken again, then a reset"; node cks-secure sed -i 's/--secure-port=6443/--secure-port=abc/' /etc/kubernetes/manifests/kube-apiserver.yaml; sleep 30; secure && bad "the break did not work"
    vm "timeout 900 bash /$SIM/pristine_reset.sh > /root/reset.log 2>&1; echo reset exit \$?"; T0=$(date +%s.%N); until_ok "the separate cluster is Ready" 400 secure || bad "after the reset"; until_ok "all Pods run after the reset" 600 steady || bad "Pods after the reset"
    o=$(chk 02); case $o in PASS*) bad "question 2 is still solved after the reset";; *) echo ">>> OK   question 2 is open again: $o";; esac; back "after the reset, off and on";;
  esac; stop_vm
fi; finish
