#!/bin/bash
# devops.sh <terraform|ansible|istio> : AlmaLinux 9 practice machine of one course; built from the official image, then every lesson is done like a student, without internet
TR=$1
H=$(dirname $(readlink -f $0)); W=/work; mkdir -p $W/m $W/kit; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; log() { echo "[$(date -u +%T)] $*"; }
trap 'kill $(cat $W/*.pid 2>/dev/null) 2>/dev/null' EXIT
rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL & apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd cloud-image-utils >/dev/null 2>&1; wait
U=https://repo.almalinux.org/almalinux/9/cloud/x86_64/images; I=AlmaLinux-9-GenericCloud-ext4-latest.x86_64.qcow2; OUT=exam-tasks-$TR-v1.qcow2; echo $OUT > $W/name
curl -sf --retry 3 https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst | zstd -dcq --long=31 > $W/old.qcow2 & (cd $W; curl -sf --retry 3 -O $U/$I; curl -sf $U/CHECKSUM | grep "[ *]$I\$" | sha256sum -c -) || { echo "official image checksum"; exit 1; }; wait $!; log downloads
modprobe nbd max_part=16; qemu-nbd -r -c /dev/nbd0 $W/old.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; mount -o ro,noload /dev/nbd0p1 $W/m; cp -r $W/m/opt/edutime-tasks $W/kit/svc; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; rm $W/old.qcow2
K=$(sha256sum < $W/kit/svc/tasks_questions.json | cut -d' ' -f1); openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/devops.enc | gzip -d > $W/lessons.json || { echo "cannot open the lessons"; exit 1; }
rm -rf $W/kit/svc/security-rpms $W/kit/svc/__pycache__; cp $H/rh/{role.sh,clean.sh,Dockerfile} $W/kit/; cp -r $H/devops $W/kit/devops
python3 -c "import json;d={k:v for k,v in json.load(open('$W/lessons.json')).items() if k.startswith('$TR-')};json.dump(d,open('$W/lessons.json','w'),ensure_ascii=False);print(len(d),'lessons');open('$W/count','w').write(str(sum(q['type']=='practical' for v in d.values() for q in v['questions'])));json.dump({k:{'setup':v['setup']} for k,v in d.items()},open('$W/kit/devops_lessons.json','w'),ensure_ascii=False)"
python3 $H/rh/patch.py $W/kit/svc/task_docker_service.py $W/kit/svc/rhcsa-zshrc && python3 $H/devops/patch_devops.py $W/kit/svc/task_docker_service.py || exit 1
# the common machine steps, without the container of the RHCSA lessons
python3 - $H/rh/provision.sh $W/kit/provision.sh <<'P'
import sys
t=open(sys.argv[1]).read().split('\n'); o=[l for l in t if not l.strip().startswith('docker build -q --network host -t exam-task-sandbox')]; assert len(t)-len(o)==1; open(sys.argv[2],'w').write('\n'.join(o))
P
qemu-img create -q -f qcow2 -F qcow2 -b $W/$I $W/b.qcow2 40G; ssh-keygen -q -t ed25519 -N '' -f $W/key; printf '#cloud-config\ndisable_root: false\nusers:\n- name: root\n  ssh_authorized_keys: ["%s"]\n' "$(cat $W/key.pub)" > $W/ud; cloud-localds $W/seed.iso $W/ud
vm() { ssh -i $W/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 "$@"; }
qemu-system-x86_64 -machine pc -m 10240 -smp 4 -accel kvm -cpu host -drive file=$W/b.qcow2,format=qcow2,if=virtio,discard=unmap,cache=unsafe -drive file=$W/seed.iso,format=raw,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -daemonize -pidfile $W/b.pid
for i in $(seq 60); do vm true 2>/dev/null && break; sleep 2; done; vm 'cloud-init status --wait >/dev/null 2>&1; df -h / | tail -1'; log "machine up"
tar -C $W -cf - kit | vm 'tar -C /root -xf -'; for s in "bash /root/kit/provision.sh alma:PROVISIONED" "bash /root/kit/devops/provision.sh $TR:DEVOPS-READY"; do vm "${s%:*}" > $W/prov.log 2>&1; grep -q "^${s##*:}" $W/prov.log || { tail -40 $W/prov.log | cut -c1-300; echo "FAIL: provision"; exit 1; }; log "${s##*:}"; done
vm 'df -h / | tail -1; docker images --format "{{.Repository}}:{{.Tag}} {{.Size}}"; ls /opt/edutime-tasks'; vm 'bash /root/kit/clean.sh' >/dev/null 2>&1; for i in $(seq 60); do kill -0 $(cat $W/b.pid) 2>/dev/null || break; sleep 1; done
qemu-img convert -O qcow2 $W/b.qcow2 $W/$OUT; qemu-img check $W/$OUT | head -1; rm $W/b.qcow2; SHA=$(sha256sum $W/$OUT | cut -d' ' -f1); echo "disk bytes $(stat -c %s $W/$OUT) sha256 $SHA"; zstd -q -15 -T4 --long=27 -f $W/$OUT -o $W/$OUT.zst; echo "archive bytes $(stat -c %s $W/$OUT.zst) sha256 $(sha256sum $W/$OUT.zst | cut -d' ' -f1)"; log packed
run() { # run <n> <cpu> : same devices as the Windows app, closed network
  local p=$((5055+$1*10)); qemu-img create -q -f qcow2 -F qcow2 -b $W/$OUT $W/o$1.qcow2; qemu-system-x86_64 -machine pc,hpet=off -m ${MEM:-4096} -smp 4 -accel kvm -cpu $2 -drive file=$W/o$1.qcow2,format=qcow2,if=virtio,cache=unsafe -netdev user,id=n0,restrict=on,hostfwd=tcp:127.0.0.1:$p-:5055,hostfwd=tcp:127.0.0.1:$((p+1))-:5056 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -vnc 127.0.0.1:$1 -serial none -daemonize -pidfile $W/v$1.pid; }
up() { local t=$(date +%s); for i in $(seq 150); do curl -s -m 2 http://127.0.0.1:$1/health | grep -q '"track": *"'$TR'"' && { echo "service of $1 ready after $(( $(date +%s)-t ))s"; return 0; }; sleep 1; done; bad "service $1 not ready"; return 1; }
off() { kill $(cat $W/v$1.pid); sleep 2; }
part() { local n=$1 c=$2; shift 2; run $n $c; up $((5055+n*10)) && DETAIL=$W/detail$n.txt python3 $H/devops/trylab.py $((5055+n*10)) $W/lessons.json "$@" > $W/part$n.txt 2>&1; echo "machine $n exit $?" >> $W/part$n.txt; off $n; }
log "all lessons, two machines at once"
case $TR in terraform) A="1 2 3 4 5" B="6 7 8 9";; ansible) A="1 2 3 4" B="5 6 7 8";; istio) A="1 2" B="3 4"; MEM=6144;; ckslab) A="1 2 3 4 5 6" B="7 8 9 10 11 12"; MEM=6144;; esac
part 1 host $(printf "$TR-%s " $A) & P1=$!; part 2 host $(printf "$TR-%s " $B) & wait $P1 $!
log "older processor"; part 3 Nehalem $TR-1
for n in 1 2 3; do echo "== machine $n"; cat $W/part$n.txt; tail -1 $W/part$n.txt | grep -q "exit 0" || bad "machine $n"; done
[ $(cat $W/part[12].txt | grep -c ' OK ') = $(cat $W/count) ] || bad "not all $(cat $W/count) practical tasks passed"
cat $W/detail*.txt > $W/out.txt 2>/dev/null; openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/out.txt -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k
zstd -dcq --long=31 $W/$OUT.zst | sha256sum | grep -q $SHA && echo "archive unpacks to the same disk" || bad archive
chmod -R a+rX $W; [ $FAIL = 0 ] && { echo "ALL TESTS PASSED"; touch $W/passed; }; log done
