#!/bin/bash
# maccks.sh <round|boots|real> : builds the ARM CKS disk again with the corrected files and tests it.
#   round  all questions untouched and solved, a reset, all questions again; then one flat archive (and the upload, when asked)
#   boots  the same disk is started again and again       real  one start as a real virtual machine with the kernel of the disk
# The files and the tests are locked with a file of the disk itself; the output leaves locked too.
WHAT=$1; T=cks; RUN=nspawn; W=/work; H=$(dirname $(readlink -f $0)); O=$W/o; P=$W/p; mkdir -p $O $P; . $H/macvm.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }
S=$W/base.qcow2; B=$W/built.qcow2; D=$W/cks-exam-arm64-v2.qcow2; SIM=opt/cks-simulator; E=cks-sim-k8s-env-1
live() { while sleep 60; do local d=$W/live; rm -rf $d; mkdir -p $d; [ $RUN = nspawn ] && LP=$(pgrep -P $(systemctl show -P MainPID vm) | head -1); { vm "uptime; docker ps -a --format '{{.Names}} {{.Status}}'; ps -eo etimes,args --sort=-etimes | grep -E 'docker exec|apt-get|kubectl|ctr |setup.sh|fixups|cks-k8s|t4.sh|reset' | grep -v grep | tail -12 | cut -c1-240; docker exec $E kubectl --kubeconfig=/shared/kubeconfig --request-timeout=8s get nodes,pods -A -o wide"; } > $O/now.txt 2>&1; lock_out
  cp $W/out.enc $W/key.enc $d/; date -u +%T > $d/result.txt; cat $W/say.txt >> $d/result.txt; (cd $d; git init -q; git add .; git -c user.name=ci -c user.email=ci@localhost commit -qm "live ${GITHUB_SHA::7}"; timeout 50 git push -qf "$PUSH_URL" HEAD:refs/heads/x86-slim-maccks-live-$WHAT); done >/dev/null 2>&1; }
why() { vm "docker ps -a --format '{{.Names}} {{.Status}}'; docker logs --tail 40 $E 2>&1 | cut -c1-260; K='timeout 15 docker exec $E kubectl --kubeconfig=/shared/kubeconfig --request-timeout=10s'; \$K get nodes -o wide; \$K get pods -A -o wide | grep -vE ' (Running|Completed) '; \$K get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -15 | cut -c1-260; for n in sim-control-plane compute-0; do echo \"-- kubelet \$n\"; docker exec $E docker exec \$n journalctl -u kubelet -n 15 --no-pager | cut -c1-320; done; docker exec $E docker exec sim-control-plane crictl ps -a | head -16" > $O/why-$1.txt 2>&1; }
node() { vm "docker exec -i $E docker exec -i $*"; }
booted() { vm "systemctl show -p SubState cks-sim-boot.service | grep -qE 'exited|failed'"; }
settled() { vm bash -s < $P/settled.sh && sleep 15 && vm bash -s < $P/settled.sh; }
appready() { curl -s -m 3 "http://10.0.2.15:5055/status?examId=cks" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(not(d.get('ready') is True and d.get('isReady') is True))" && curl -s -m 3 -o /dev/null -w '%{http_code}' http://10.0.2.15/ | grep -q 200; }
# The published disk misses images on its second worker (the Pods there never start again). Every image the questions use must be on both workers.
images() { local n i l; l=$( { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath=\"{.items[*].spec.containers[*].image}\"" | tr ' ' '\n'; echo; grep -rhoE '^ *(- )?image: *[^ ]+' $P/sim/banks/*/*/setup.sh $P/sim/starter_files | sed 's/.*image: *//'; echo alpine:3.18.5; } | tr -d "\"'" | sed 's#^docker.io/##; s#^library/##' | grep -vE '[$]|^registry.k8s.io|^sha256|calico|ingress-nginx|kindest|^alpine:3.18.1$|^$' | sort -u); echo "$l" > $O/images-wanted.txt
  for i in $l; do for n in sim-worker compute-0; do node $n crictl inspecti -q "$i" >/dev/null 2>&1 < /dev/null && continue; echo "missing $n $i"
    [ -n "$(docker images -q "$i")" ] || docker pull -q --platform linux/arm64 "$i" >/dev/null 2>&1 || { echo "not available $i"; continue; }
    docker save "$i" | node $n ctr -n k8s.io images import - >/dev/null && echo "added $n $i"; done; done > $O/images-log.txt 2>&1 < /dev/null; echo "  images added: $(grep -c ^added $O/images-log.txt), not available: $(grep ^not $O/images-log.txt | sort -u | sed 's/not available //' | tr '\n' ' ')"; }
# A pull that was cut off by a power off makes the kubelet ask the registry for that image for ever, also when the image is on the disk: without these notes every image counts as brought with the disk.
# The published disk had the admission plugin AlwaysPullImages: its Pods carry "Always" and need the internet at every start, and their failing pulls also stop other Pods with the same image.
steady() { nodes && sleep 12 && nodes && sleep 12 && nodes; }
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
  log "files"; qemu-img create -q -f qcow2 -F qcow2 -b $S $B; disk_open $B; M=$W/m
  (cd $P/sim && find . -type f -printf '%P\n') | while read -r f; do if [ -e "$M/$SIM/$f" ]; then cat "$P/sim/$f" > "$M/$SIM/$f"; else install -D -m 644 "$P/sim/$f" "$M/$SIM/$f"; fi; case "$f" in *.sh|starter_files/bom|starter_files/trivy) chmod 755 "$M/$SIM/$f";; esac; done
  rm -f $M/$SIM/edutime-hosts.sh; sed -i 's/^TimeoutStartSec=.*/TimeoutStartSec=1200/' $M/etc/systemd/system/cks-sim-boot.service; n=0
  for t in bom trivy; do for f in $(find $M/var/lib/docker/overlay2 -path "*/diff/usr/local/bin/$t" -type f); do cat $P/sim/starter_files/$t > $f; chmod 755 $f; n=$((n + 1)); done; done; echo "  copies of the two tools: $n"; [ $n -ge 2 ] || return 1
  disk_close; wait $FETCH || { tail -5 $O/fetch.txt; return 1; }; log "the Kubernetes files are here"; start_vm $B || return 1
  until_ok "machine started" 900 booted && until_ok "3 nodes Ready" 900 nodes || return 1; log "images of the questions"; images; log "starting settings"
  G=/$SIM/golden_master/nodes/sim-control-plane
  for f in etcd kube-apiserver kube-controller-manager kube-scheduler; do # every setting as on Windows, the version stays until the update below
    i=$(node sim-control-plane sed -n "'s/^ *image: //p'" /etc/kubernetes/manifests/$f.yaml); [ -n "$i" ] || return 1; sed "s#^\( *image: \).*#\1$i#" $P/gold/$f.yaml > $W/g.yaml; node sim-control-plane cat /etc/kubernetes/manifests/$f.yaml | diff - $W/g.yaml > $O/gold-$f.txt
    node sim-control-plane sh -c "'cat > /etc/kubernetes/manifests/$f.yaml'" < $W/g.yaml; vm "cat > $G/kubernetes/manifests/$f.yaml" < $W/g.yaml; done
  node sim-control-plane cat /var/lib/kubelet/config.yaml | diff - $P/gold/kubelet-config.yaml > $O/gold-kubelet.txt; node sim-control-plane sh -c "'cat > /var/lib/kubelet/config.yaml; systemctl restart kubelet'" < $P/gold/kubelet-config.yaml; vm "cat > $G/kubelet/config.yaml" < $P/gold/kubelet-config.yaml
  sleep 25; T0=$(date +%s.%N); until_ok "3 nodes Ready again" 400 steady || return 1
  pullrule; T0=$(date +%s.%N); until_ok "all Pods run" 240 podsok || { why pullrule; echo "  continued without them"; }
  log "Kubernetes update"; mkdir -p $W/m/root/k8s; cp -r $W/k8s/. $W/m/root/k8s/; cp $P/cks-k8s.sh $W/m/root/; vm "bash /root/cks-k8s.sh apply /root/k8s; r=\$?; rm -rf /root/k8s /root/cks-k8s.sh; exit \$r" > $O/k8s.txt 2>&1 || { tail -3 $O/k8s.txt | cut -c1-200; return 1; }; grep -E '^  (sim|compute)-' $O/k8s.txt
  log "starting state of the questions"; vm "bash /$SIM/tools/cks-fixups.sh build" > $O/fixups.txt 2>&1 || return 1; T0=$(date +%s.%N); until_ok "all Pods run, the old ones are gone" 900 settled || return 1
  log "golden copy"; cp $P/golden.sh $W/m/root/golden.sh; vm "bash /root/golden.sh < /dev/null; r=\$?; rm -f /root/golden.sh; exit \$r" > $O/golden.txt 2>&1 && grep -q "golden etcd: [0-9]" $O/golden.txt || { tail -3 $O/golden.txt | cut -c1-200; return 1; }; cat $O/golden.txt; log "power off"; stop_vm
  disk_open $B; find $M/var/lib/docker/containers $M/var/lib/docker/volumes/cks_sim_dind/_data/containers -name '*-json.log*' -size +0 -exec truncate -s 0 {} +
  rm -rf $M/var/log/journal/* $M/var/cache/apt/archives/*.deb $M/var/cache/apt/*.bin $M/tmp/* $M/var/tmp/* $M/root/.ssh/authorized_keys.build; [ -s $M/$SIM/golden_master/etcd/member/snap/db ] || return 1; df -m $M | tail -1; disk_close; log "built"; }
open_exam() { qemu-img create -q -f qcow2 -F qcow2 -b ${2:-$B} $W/vm.qcow2; log "start: $1"; start_vm $W/vm.qcow2 && until_ok "READY FOR THE APP" 400 appready && { echo "$1 $(el)" >> $O/times.txt; until_ok "all Pods run" 500 podsok && until_ok "3 nodes Ready" 500 nodes; } || { bad "start $1"; why "$1"; return 1; }; }
questions() { log "questions: $1"; cp $P/t4.sh $W/m/root/t4.sh; vm "bash /root/t4.sh full" > $O/questions-$1.txt 2>&1 && echo "  all passed" || bad "questions $1"; echo "  OK $(grep -cE '^>>> OK' $O/questions-$1.txt), BAD $(grep -cE '^>>> BAD' $O/questions-$1.txt) $(grep -oE '^>>> BAD +q[0-9]+ [a-z]+' $O/questions-$1.txt | sed 's/>>> BAD *//' | tr '\n' ';')"; }
state() { cp $P/state.sh $W/m/root/state.sh; vm 'bash /root/state.sh 2>&1' > $O/state-$1.txt; echo "  state $1: $(wc -l < $O/state-$1.txt) lines"; }

exec > >(tee $W/say.txt) 2>&1
mac_host; log "download"; (curl -sf --retry 3 https://cdn.edutime.az/mac/labs/cks-exam-arm64-v1.qcow2.zst | zstd -dcq --long=31 > $S); [ $(stat -c %s $S) = 18478727168 ] || { echo "wrong disk size"; exit 1; }
disk_open $S; K=$(sha256sum < $W/m/$SIM/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); disk_close; openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/maccks.enc | tar -xz -C $P || { echo "cannot open the payload"; exit 1; }; . $P/settings
systemctl start docker; bash $P/cks-k8s.sh fetch $W/k8s > $O/fetch.txt 2>&1 & FETCH=$!; [ -n "$PUSH_URL" ] && { live & LIVE=$!; }
if build; then case $WHAT in
  round) open_exam new && { state start; questions first; log reset; vm "timeout 900 bash /$SIM/pristine_reset.sh > /root/reset.log 2>&1; echo reset exit \$?; cp /root/reset.log /root/r.log"; T0=$(date +%s.%N); until_ok "nodes after the reset" 300 nodes || bad reset; until_ok "all Pods run" 500 podsok || { bad "Pods after the reset"; why reset; }; state reset; questions after-reset; }; stop_vm
    [ $FAIL = 0 ] && touch $W/passed;;
  boots) for i in 1 2 3 4 5 6; do open_exam run$i; stop_vm; done;;
  real) RUN=tcg; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-arm qemu-efi-aarch64 >/dev/null 2>&1; qemu-img create -q -f qcow2 -F qcow2 -b $B $W/vm.qcow2; log "real machine"; start_vm $W/vm.qcow2; until_ok "enter" 900 vm true; until_ok "cluster is up" 2400 shready; until_ok "3 nodes Ready" 2400 nodes && until_ok "all Pods run" 3000 podsok || { bad "real machine"; why real; }; vm 'uname -r; journalctl -b -u cks-sim-boot --no-pager' > $O/real.txt 2>&1; tail -4 $O/real.txt | cut -c1-120; stop_vm;;
esac; else bad build; why build; stop_vm; fi
if [ $FAIL = 0 ] && [ $WHAT = round ] && [ "$UPLOAD" = yes ]; then log "one flat file"; disk_open $B; fstrim $W/m; umount $W/m; zerofree /dev/nbd0p1; e2fsck -fn /dev/nbd0p1 | tail -1; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 2; qemu-img convert -O qcow2 $B $D; qemu-img check $D | head -1; echo "disk $(stat -c %s $D) bytes"
  zstd -q -12 -T0 --long=31 -f $D -o $D.zst; zstd -dcq --long=31 $D.zst | cmp - $D || bad archive; echo "archive $(stat -c %s $D.zst) bytes, sha256 $(sha256sum $D.zst | cut -d' ' -f1)"; fi
echo "seconds until the exam opens on this runner:"; cat $O/times.txt 2>/dev/null; kill $LIVE 2>/dev/null; lock_out; [ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done; sleep 1
