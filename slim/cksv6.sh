#!/bin/bash
# cksv6.sh : the published Windows CKS disk slim-v5, corrected so that every Pod also starts without internet. Nothing else changes.
# The Pods of the old disk carried "Always" and some images were only on one worker. The tests are locked with a file of the disk itself.
T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; O=$W/o; P=$W/p; SIM=opt/cks-simulator; E=$NAME-k8s-env-1; rm -rf $P; mkdir -p $O $P; D=$W/cks-exam-slim-v6.qcow2
node() { vm "docker exec -i $E docker exec -i $*"; }
disk_open() { qemu-nbd -c /dev/nbd0 $1; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount /dev/nbd0p1 $W/m; }
disk_close() { umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; }
start_vm() { T0=$(date +%s.%N); qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio,discard=unmap -netdev user,id=n0${RES:-},hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
podsok() { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers" | awk '$1!="clever-cactus"{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed") b=1; n++} END{exit b||n<10}'; }
steady() { nodes && podsok && sleep 20 && podsok && sleep 20 && podsok && sleep 20 && podsok; } # right after the start the cluster still shows the Pods of the time before the power off
settled() { vm bash -s < $P/settled.sh && sleep 15 && vm bash -s < $P/settled.sh; }
appready() { curl -s -m 3 "http://127.0.0.1:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8088/ | grep -q 200; }
why() { vm "K='timeout 15 docker exec $E kubectl --kubeconfig=/shared/kubeconfig'; \$K get nodes; \$K get pods -A -o wide; \$K get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -30 | cut -c1-300" > $O/why-$1.txt 2>&1; }
questions() { log "questions: $1"; vm 'cat > /root/t4.sh' < $P/t4.sh; vm "bash /root/t4.sh full" > $O/questions-$1.txt 2>&1 || { bad "questions $1"; why "$1"; }; echo "  OK $(grep -cE '^>>> OK' $O/questions-$1.txt), BAD $(grep -cE '^>>> BAD' $O/questions-$1.txt)"; }
state() { vm 'cat > /root/state.sh' < $P/state.sh; vm 'bash /root/state.sh 2>&1' > $O/state-$1.txt; }
images() { local n i l; l=$( { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath=\"{.items[*].spec.containers[*].image}\"" | tr ' ' '\n'; echo; grep -rhoE '^ *(- )?image: *[^ ]+' $P/sim/banks/*/*/setup.sh $P/sim/starter_files | sed 's/.*image: *//'; echo alpine:3.18.5; } | tr -d "\"'" | sed 's#^docker.io/##; s#^library/##' | grep -vE '[$]|^registry.k8s.io|^sha256|calico|ingress-nginx|kindest|^alpine:3.18.1$|^$' | sort -u); echo "$l" > $O/images-wanted.txt
  for i in $l; do for n in sim-worker compute-0; do node $n crictl inspecti -q "$i" >/dev/null 2>&1 < /dev/null && continue; echo "missing $n $i"
    [ -n "$(docker images -q "$i")" ] || docker pull -q --platform linux/amd64 "$i" >/dev/null 2>&1 || { echo "not available $i"; continue; }
    docker save "$i" | node $n ctr -n k8s.io images import - >/dev/null && echo "added $n $i"; done; done > $O/images-log.txt 2>&1 < /dev/null; echo "  images added: $(grep -c ^added $O/images-log.txt), not available: $(grep ^not $O/images-log.txt | sort -u | sed 's/not available //' | tr '\n' ' ')"; }
pullrule() { local n l K="docker exec $E kubectl --kubeconfig=/shared/kubeconfig"; for n in sim-worker compute-0; do node $n systemctl stop kubelet < /dev/null; done
  l=$(vm "$K get pods -A -o json" | python3 -c "import json,sys
for p in json.load(sys.stdin)['items']:
    if any(c.get('imagePullPolicy')=='Always' for c in p['spec']['containers']+p['spec'].get('initContainers',[])): print(p['metadata']['namespace']+'/'+p['metadata']['name'])")
  vm "$K get deploy,ds,sts -A -o json" | python3 -c "import json,sys
for d in json.load(sys.stdin)['items']:
    t=d['spec']['template']['spec']; p={k:[{'name':c['name'],'imagePullPolicy':'IfNotPresent'} for c in t.get(k,[]) if c.get('imagePullPolicy')=='Always'] for k in ('containers','initContainers')}; p={k:v for k,v in p.items() if v}
    if p: print(d['kind'].lower()+'/'+d['metadata']['name'],d['metadata']['namespace'],json.dumps({'spec':{'template':{'spec':p}}},separators=(',',':')))" > $O/always.txt
  while read -r d n j; do vm "$K -n $n patch $d --type strategic -p '$j'" < /dev/null; done < $O/always.txt 2>&1 | sed 's/^/  /'
  for p in $l; do vm "$K -n ${p%/*} delete pod ${p#*/} --force --grace-period=0" >/dev/null 2>&1; done
  for n in sim-worker compute-0; do node $n sh -c "'cd /var/lib/kubelet/image_manager && echo \$(ls pulling | wc -l)/\$(ls pulled | wc -l); rm -f pulling/* pulled/*; systemctl start kubelet'" < /dev/null; done | paste -sd' ' | sed 's/^/  pulls on the workers, unfinished and recorded: /'; echo "  Pods made again: $(echo $l | wc -w)"; }
build() {
  disk_open $W/disk.qcow2; AK=$W/authorized_keys; cp $W/m/root/.ssh/authorized_keys $AK 2>/dev/null || : > $AK; mkdir -p $P/sim; cp -r $W/m/$SIM/banks $W/m/$SIM/starter_files $P/sim/; K=$(sha256sum < $W/m/$SIM/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); disk_close
  openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cksv6.enc | tar -xz -C $P || return 1; . $P/settings
  log "start with internet"; mk_vm $W/disk.qcow2; start_vm; until_ok "3 nodes Ready" 400 nodes || return 1; until_ok "all Pods run" 400 steady || { why first; return 1; }
  log "images of the questions"; images; cat $O/images-log.txt | sed 's/^/    /' | head -40; log "the Pods use the images of the disk"; pullrule; T0=$(date +%s.%N); until_ok "all Pods run again" 600 steady || { why pullrule; return 1; }; until_ok "the old Pods are gone" 600 settled || { why pullrule; return 1; }
  log "golden copy"; vm 'cat > /root/golden.sh' < $P/golden.sh; vm "bash /root/golden.sh < /dev/null; r=\$?; rm -f /root/golden.sh; exit \$r" > $O/golden.txt 2>&1 && grep -q "golden etcd: [0-9]" $O/golden.txt || { tail -3 $O/golden.txt | cut -c1-200; return 1; }; cat $O/golden.txt
  log "power off"; stop_vm; disk_open $W/vm.qcow2; M=$W/m; if [ -s $AK ]; then cat $AK > $M/root/.ssh/authorized_keys; else rm -f $M/root/.ssh/authorized_keys; fi; [ -s $M/$SIM/golden_master/etcd/member/snap/db ] || return 1
  find $M/var/lib/docker/containers $M/var/lib/docker/volumes/cks_sim_dind/_data/containers -name '*-json.log*' -size +0 -exec truncate -s 0 {} +; rm -rf $M/var/log/journal/* $M/tmp/* $M/var/tmp/*; df -m $M | tail -1
  fstrim $M; umount $M; zerofree /dev/nbd0p1; e2fsck -fn /dev/nbd0p1 | tail -1; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 2; qemu-img convert -O qcow2 $W/vm.qcow2 $D && qemu-img check $D | head -1; rm -f $W/vm.qcow2 $W/disk.qcow2; log "built"; }
open_exam() { RES=,restrict=on; mk_vm $D; log "start without internet: $1"; start_vm; until_ok "READY FOR THE APP" 400 appready && echo "$1 $(el)" >> $O/times.txt && until_ok "all Pods run and stay so" 500 steady || { bad "start $1"; why "$1"; return 1; }; vm 'timeout 6 bash -c "</dev/tcp/1.1.1.1/443"' 2>/dev/null && bad "the machine has internet"; true; }

prepare_host; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq zerofree >/dev/null 2>&1; log "download"; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v5.qcow2.zst | zstd -dcq --long=31 > $W/disk.qcow2; [ $(stat -c %s $W/disk.qcow2) = 21291663360 ] || { echo "wrong disk size"; exit 1; }
if build; then
  for r in 1 2 3; do open_exam $r; stop_vm; done
  open_exam new && { state start; questions first; log reset; vm "timeout 900 bash /$SIM/pristine_reset.sh > /root/reset.log 2>&1; echo reset exit \$?"; T0=$(date +%s.%N); until_ok "all Pods run after the reset" 600 steady || { bad "Pods after the reset"; why reset; }; state reset; questions after-reset; }; stop_vm
else bad build; stop_vm; fi
if [ $FAIL = 0 ]; then log "archive"; zstd -q -12 -T0 --long=31 -f $D -o $D.zst; zstd -dcq --long=31 $D.zst | cmp - $D || bad archive; echo "disk $(stat -c %s $D) bytes, archive $(stat -c %s $D.zst) bytes, sha256 $(sha256sum $D.zst | cut -d' ' -f1)"; [ $FAIL = 0 ] && touch $W/passed; fi
echo "seconds until the exam opens on this runner, without internet:"; cat $O/times.txt; openssl rand -hex 32 > $W/k; tar -C $O -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k; chmod a+r $W/*.enc; [ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done; sleep 1
