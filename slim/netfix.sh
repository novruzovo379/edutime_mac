#!/bin/bash
# netfix.sh : small extra file for the small CKA disk. The outer container network gets a fixed range, so it can
# no longer share 172.19.0.0/16 with the cluster network inside k8s-env. Then many first starts + a stop/start of a used disk.
T=cka; . $(dirname $(readlink -f $0))/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }
S=$W/cka-exam.qcow2; F=$W/cka-net-v1.qcow2; prepare_host; lscpu | grep '^Model name'
log "download small disk"; curl -sf --retry 3 https://cdn.edutime.az/labs/cka-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 | tee $S | sha256sum; ls -l $S
cd $W; qemu-img create -q -f qcow2 -F qcow2 -b cka-exam.qcow2 $F; qemu-nbd -c /dev/nbd0 $F; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done
mkdir -p $W/m; mount -o noatime /dev/nbd0p1 $W/m; D=$W/m/opt/cka-simulator; ls $D | tr '\n' ' '; echo; grep -nE 'docker (compose|network)|172\.' $D/*.sh | cut -c1-200
C=$(ls $D/docker-compose.y*ml | head -1); sed -n '/^networks:/,$p' $C
python3 - $C $D/cka_sim_boot.sh <<'P' || exit 1
import sys,re
c,b=sys.argv[1:]; t=open(c).read(); h,n=t.split('\nnetworks:\n',1)
r=lambda s:f"    ipam:\n      config:\n        - subnet: {s}\n"
assert n.count("  default: {}\n")==1 and n.count("  controlnet:\n    internal: true")==1, n
n=n.replace("  default: {}\n","  # never 172.17-172.19: the cluster inside k8s-env uses them\n  default:\n"+r("172.30.0.0/16")).replace("  controlnet:\n    internal: true","  controlnet:\n    internal: true\n"+r("172.31.0.0/16").rstrip("\n"))
open(c,'w').write(h+'\nnetworks:\n'+n)
s=open(b).read(); u='docker compose -p cka-simulator up -d\n'; assert s.count(u)==1
s=s.replace(u,'''# networks made by an earlier version may overlap with the cluster network: make them again (volumes stay)
if { docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' cka-simulator_default cka-simulator_controlnet 2>/dev/null || true; } | grep -qE '172\\.1[789]\\.'; then
  docker compose -p cka-simulator down >/dev/null 2>&1 || true
fi
'''+u); open(b,'w').write(s)
P
bash -n $D/cka_sim_boot.sh || exit 1; echo "--- new"; sed -n '/^networks:/,$p' $C; sed -n 1,24p $D/cka_sim_boot.sh; sync; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; qemu-img check $F | head -1; cp $F $W/keep.qcow2
K="docker exec cka-sim-k8s-env-1"; api() { vm "$K timeout 10 kubectl --kubeconfig=/shared/kubeconfig --request-timeout=5s get --raw /readyz" 2>/dev/null | grep -q ok; }
nodes() { [ "$(vm "$K timeout 20 kubectl --kubeconfig=/shared/kubeconfig --request-timeout=8s get nodes --no-headers" | grep -c ' Ready')" = 2 ]; }
state() { vm "$K hostname -i; docker network inspect -f '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}' cka-simulator_default cka-simulator_examnet cka-simulator_controlnet" | tr '\n' ' '; echo; }
one() { until_ok ssh 100 vm true; until_ok "web page" 300 web || bad web; until_ok api 90 api || bad api; until_ok "2 nodes Ready" 150 nodes || bad nodes; until_ok "boot service done" 400 bootdone || bad "boot service"; session || bad session; state; }
case $1 in
 first*) for n in 1 2 3 4 5; do echo "== first start $n"; mk_vm $F; start_vm; one; stop_vm; done;;
 reset) echo "== first start"; mk_vm $F; start_vm; one; echo "== reset"; vm "timeout 600 bash /opt/cka-simulator/pristine_reset.sh >/dev/null 2>&1; echo reset exit \$?"; T0=$(date +%s.%N); until_ok "2 nodes Ready after reset" 200 nodes || bad reset; state; stop_vm;;
 used) echo "== first start"; mk_vm $F; start_vm; one; for n in 2 3; do echo "== start $n of the same disk"; stop_vm; start_vm; one; done; vm "docker ps --format '{{.Names}} {{.Status}}'"; stop_vm;;
 old) echo "== first start"; mk_vm $F; start_vm; one; echo "== start with the old overlapping network"; vm "cd /opt/cka-simulator && docker compose -p cka-simulator down 2>&1 | tail -1; docker network create --subnet 172.19.0.0/16 --label com.docker.compose.project=cka-simulator --label com.docker.compose.network=default cka-simulator_default >/dev/null && echo old network made; sync"; stop_vm; start_vm; one; stop_vm;;
 oldrun) echo "== first start"; mk_vm $F; start_vm; one; echo "== start after a full run on the old overlapping network"; vm "cd /opt/cka-simulator && f=\$(ls docker-compose.y*ml | head -1) && cp \$f /root/c && docker compose -p cka-simulator down 2>&1 | tail -1; sed -i 's/172\\.30\\.0\\.0/172.19.0.0/' \$f; docker compose -p cka-simulator up -d 2>&1 | tail -1; docker network inspect -f '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}} {{len .Containers}} containers' cka-simulator_default; cp /root/c \$f; sync"; stop_vm; start_vm; one; stop_vm;;
esac
echo "file bytes $(stat -c %s $W/keep.qcow2) sha256 $(sha256sum $W/keep.qcow2 | cut -d' ' -f1)"; [ $FAIL = 0 ] && { echo "ALL TESTS PASSED"; touch $W/passed; }; chmod -R a+rX $W; log done
