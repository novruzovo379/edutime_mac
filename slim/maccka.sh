#!/bin/bash
# maccka.sh <round|boots|real> : builds the ARM CKA disk again with the corrected files and tests it (see maccks.sh).
#   round  all questions untouched, wrong, solved, a second start, all again; then one flat archive (and the upload, when asked)
#   boots  the same disk is started again and again       real  one start as a real virtual machine with the kernel of the disk
WHAT=$1; T=cka; RUN=nspawn; W=/work; H=$(dirname $(readlink -f $0)); O=$W/o; P=$W/p; mkdir -p $O $P; . $H/macvm.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }
S=$W/base.qcow2; B=$W/built.qcow2; D=$W/cka-exam-arm64-v2.qcow2; SIM=opt/cka-simulator; E=cka-sim-k8s-env-1
live() { while sleep 60; do local d=$W/live; rm -rf $d; mkdir -p $d; [ $RUN = nspawn ] && LP=$(pgrep -P $(systemctl show -P MainPID vm) | head -1); { vm "uptime; docker ps -a --format '{{.Names}} {{.Status}}'; docker exec $E kubectl --kubeconfig=/shared/kubeconfig --request-timeout=8s get nodes,pods -A -o wide"; } > $O/now.txt 2>&1; lock_out
  cp $W/out.enc $W/key.enc $d/; date -u +%T > $d/result.txt; cat $W/say.txt >> $d/result.txt; (cd $d; git init -q; git add .; git -c user.name=ci -c user.email=ci@localhost commit -qm "live ${GITHUB_SHA::7}"; timeout 50 git push -qf "$PUSH_URL" HEAD:refs/heads/x86-slim-maccka-live-$WHAT); done >/dev/null 2>&1; }
why() { vm "docker ps -a --format '{{.Names}} {{.Status}}'; journalctl -b -u cka-sim-boot --no-pager | tail -40; docker logs --tail 60 $E 2>&1 | cut -c1-260; K='timeout 15 docker exec $E kubectl --kubeconfig=/shared/kubeconfig --request-timeout=10s'; \$K get nodes -o wide; \$K get pods -A -o wide | grep -vE ' (Running|Completed) '; \$K get events -A --field-selector type=Warning --sort-by=.lastTimestamp | tail -20 | cut -c1-400" > $O/why-$1.txt 2>&1; }
node() { vm "docker exec -i $E docker exec -i $*"; }
booted() { vm "systemctl show -p SubState cka-sim-boot.service | grep -qE 'exited|dead' && journalctl -b -u cka-sim-boot.service | grep -q 'cka-boot\] Ready'"; }
settled() { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers" | awk '{split($3,a,"/"); if (a[1]!=a[2] && $4!="Completed" && !($4=="Pending" && $1~/^(priority|wordpress)$/)) b=1; n++} END{exit b||n<20}'; }
web() { curl -s -m 3 http://127.0.0.1:8088/ | grep -qi '<html\|<!doctype'; }
images() { local n i l; l=$( { vm "docker exec $E kubectl --kubeconfig=/shared/kubeconfig get pods -A -o jsonpath=\"{.items[*].spec.containers[*].image}\"" | tr ' ' '\n'; echo; grep -rhoE '^ *(- )?image: *[^ ]+' $P/sim/banks/*/*/setup.sh | sed 's/.*image: *//'; echo nginx:alpine; echo quay.io/tigera/operator:v1.34.5; } | tr -d "\"'" | sed 's#^docker.io/##; s#^library/##' | grep -vE '[${]|^sha256|^registry.k8s.io/(kube-|etcd|coredns)|^$' | sort -u); echo "$l" > $O/images-wanted.txt
  for i in $l; do for n in sim-control-plane sim-worker; do node $n crictl inspecti -q "$i" >/dev/null 2>&1 < /dev/null && continue; echo "missing $n $i"
    [ -n "$(docker images -q "$i")" ] || docker pull -q --platform linux/arm64 "$i" >/dev/null 2>&1 || { echo "not available $i"; continue; }
    docker save "$i" | node $n ctr -n k8s.io images import - >/dev/null && echo "added $n $i"; done; done > $O/images-log.txt 2>&1 < /dev/null; echo "  images added: $(grep -c ^added $O/images-log.txt), not available: $(grep ^not $O/images-log.txt | sort -u | sed 's/not available //' | tr '\n' ' ')"
  for n in sim-control-plane sim-worker; do for i in docker.io/library/nginx:alpine quay.io/tigera/operator:v1.34.5; do node $n crictl inspecti -q $i >/dev/null 2>&1 < /dev/null || { echo "image $i is not on $n"; return 1; }; done; done; }
build() {
  log "files"; qemu-img create -q -f qcow2 -F qcow2 -b $S $B; disk_open $B; M=$W/m; [ -s "$M/$SIM/banks/cka-mock-01/q05/cri-dockerd_0.3.9.3-0.ubuntu-jammy_arm64.deb" ] || { echo "the ARM package of question 5 is not on the disk"; return 1; }
  (cd $P/sim && find . -type f -printf '%P\n') | while read -r f; do if [ -e "$M/$SIM/$f" ]; then cat "$P/sim/$f" > "$M/$SIM/$f"; else install -D -m 644 "$P/sim/$f" "$M/$SIM/$f"; fi; case "$f" in *.sh) chmod 755 "$M/$SIM/$f";; esac; done
  rm -f $M/$SIM/edutime-hosts.sh; U=$(ls $M/etc/systemd/system/cka-sim-boot.service $M/lib/systemd/system/cka-sim-boot.service 2>/dev/null | head -1); sed -i 's/^TimeoutStartSec=.*/TimeoutStartSec=3600/' $U; grep -E '^Timeout' $U; disk_close
  start_vm $B || return 1; until_ok "machine started" 1200 booted && until_ok "all Pods run" 900 settled || return 1
  log "images of the questions"; images || return 1
  log "golden copy"; vm "set -o pipefail; rm -f /$SIM/golden_seed/instance1_home.tar.gz; docker exec cka-sim-instance-1-1 sh -c 'rm -f /home/argo/argo_helm.yaml /home/*/resources.yaml /home/*/subject.yaml; tar -C / -czf - home root etc/sysctl.d' > /root/home.tgz; mv /root/home.tgz /$SIM/golden_seed/instance1_home.tar.gz; tar -tzf /$SIM/golden_seed/instance1_home.tar.gz | grep -c ." || return 1
  vm "docker exec cka-sim-desktop-1 sh -c 'grep -q docs-proxy /etc/firefox/policies/policies.json && grep -q remote /usr/share/novnc/defaults.json'" || { echo "the desktop has no browser rules"; return 1; }
  vm "docker stop -t 2 cka-sim-facilitator-1 >/dev/null; rm -rf /var/lib/docker/volumes/cka-simulator_session/_data/* /var/lib/docker/volumes/cka-simulator_state/_data/*; docker stop -t 60 $E >/dev/null; sync"; log "power off"; stop_vm
  disk_open $B; find $M/var/lib/docker/containers $M/var/lib/docker/volumes/cka-simulator_dind/_data/containers -name '*-json.log*' -size +0 -exec truncate -s 0 {} +
  rm -rf $M/var/log/journal/* $M/var/cache/apt/archives/*.deb $M/var/cache/apt/*.bin $M/tmp/* $M/var/tmp/*; [ -s $M/$SIM/golden_master/etcd/member/snap/db ] || return 1; df -m $M | tail -1; disk_close; log "built"; }
open_exam() { qemu-img create -q -f qcow2 -F qcow2 -b $B $W/vm.qcow2; log "start: $1"; start_vm $W/vm.qcow2 && until_ok "web page" 400 web && until_ok "boot service done" 600 booted && { echo "$1 $(el)" >> $O/times.txt; until_ok "all Pods run" 500 settled; } || { bad "start $1"; why "$1"; return 1; }; }

exec > >(tee $W/say.txt) 2>&1
mac_host; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq socat >/dev/null 2>&1; log "download"; (curl -sf --retry 3 https://cdn.edutime.az/mac/labs/cka-exam-arm64-v1.qcow2.zst | zstd -dcq --long=31 > $S); qemu-img check $S 2>&1 | head -1
disk_open $S; K=$(sha256sum < $W/m/$SIM/banks/cka-mock-01/q01/solution.md | cut -d' ' -f1); disk_close; openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/maccka.enc | tar -xz -C $P || { echo "cannot open the payload"; exit 1; }; . $P/settings
systemctl start docker; (socat TCP-LISTEN:8088,bind=127.0.0.1,fork,reuseaddr TCP:10.0.2.15:80 >/dev/null 2>&1 &); [ -n "$PUSH_URL" ] && { live & LIVE=$!; }
if build; then case $WHAT in
  round) # the test files call start_vm and the name of the boot check without a disk
    open_exam new && { eval "$(declare -f start_vm | sed '1s/start_vm/start_disk/')"; start_vm() { start_disk ${1:-$W/vm.qcow2}; }; bootdone() { booted; }; . $P/tests/run.sh; T0=$(date +%s.%N); questions; grep -c '' $O/info.txt >/dev/null; }; stop_vm; [ $FAIL = 0 ] && touch $W/passed;;
  boots) for i in 1 2 3 4 5 6; do open_exam run$i; stop_vm; done;;
  real) RUN=tcg; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-arm qemu-efi-aarch64 >/dev/null 2>&1; qemu-img create -q -f qcow2 -F qcow2 -b $B $W/vm.qcow2; log "real machine"; start_vm $W/vm.qcow2; until_ok "enter" 900 vm true; until_ok "boot service done" 3000 booted && until_ok "all Pods run" 3000 settled || { bad "real machine"; why real; }
    vm "docker exec cka-sim-desktop-1 curl -s -o /dev/null -m 60 -w '%{http_code}' -x http://docs-proxy:3128 https://kubernetes.io/docs/home/" | grep -q 200 && echo "  the documentation opens in the desktop" || bad "documentation"; vm 'uname -r; journalctl -b -u cka-sim-boot --no-pager' > $O/real.txt 2>&1; tail -4 $O/real.txt | cut -c1-120; stop_vm;;
esac; else bad build; why build; stop_vm; fi
if [ $FAIL = 0 ] && [ $WHAT = round ] && [ "$UPLOAD" = yes ]; then log "one flat file"; disk_open $B; fstrim $W/m; umount $W/m; zerofree /dev/nbd0p1; e2fsck -fn /dev/nbd0p1 | tail -1; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 2; qemu-img convert -O qcow2 $B $D; qemu-img check $D | head -1; echo "disk $(stat -c %s $D) bytes"
  zstd -q -12 -T0 --long=31 -f $D -o $D.zst; zstd -dcq --long=31 $D.zst | cmp - $D || bad archive; echo "archive $(stat -c %s $D.zst) bytes, sha256 $(sha256sum $D.zst | cut -d' ' -f1)"; fi
echo "seconds until the exam is ready on this runner:"; cat $O/times.txt 2>/dev/null; kill $LIVE 2>/dev/null; lock_out; [ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done; sleep 1
