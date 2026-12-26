#!/bin/bash
# rh.sh <alma|ubuntu> : AlmaLinux 9 and Ubuntu 24.04 practice machines from the official images, then tests with the devices of the Windows app
D=$1; H=$(dirname $(readlink -f $0)); W=/work; mkdir -p $W/m; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; log() { echo "[$(date -u +%T)] $*"; }
trap 'kill $(cat $W/*.pid 2>/dev/null) 2>/dev/null' EXIT
rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL & apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd cloud-image-utils >/dev/null 2>&1; wait
if [ $D = alma ]; then U=https://repo.almalinux.org/almalinux/9/cloud/x86_64/images; I=AlmaLinux-9-GenericCloud-ext4-latest.x86_64.qcow2; SUM=CHECKSUM; else U=https://cloud-images.ubuntu.com/noble/current; I=noble-server-cloudimg-amd64.img; SUM=SHA256SUMS; fi
OUT=exam-tasks-$([ $D = alma ] && echo alma9 || echo ubuntu24)-v1.qcow2; echo $OUT > $W/name
curl -sf --retry 3 https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst | zstd -dcq --long=31 > $W/old.qcow2 & (cd $W; curl -sf --retry 3 -O $U/$I; curl -sf $U/$SUM | grep "[ *]$I\$" | sha256sum -c -) || { echo "official image checksum"; exit 1; }; wait $!; log downloads
qemu-img create -q -f qcow2 -F qcow2 -b $W/old.qcow2 $W/oldvm.qcow2; modprobe nbd max_part=16; qemu-nbd -r -c /dev/nbd0 $W/old.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; mount -o ro,noload /dev/nbd0p1 $W/m; mkdir -p $W/kit; cp -r $W/m/opt/edutime-tasks $W/kit/svc; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null
rm -rf $W/kit/svc/security-rpms $W/kit/svc/__pycache__; cp $H/rh/{role.sh,Dockerfile,provision.sh,clean.sh} $W/kit/; python3 $H/rh/patch.py $W/kit/svc/task_docker_service.py $W/kit/svc/rhcsa-zshrc || exit 1
qemu-img create -q -f qcow2 -F qcow2 -b $W/$I $W/b.qcow2 20G; ssh-keygen -q -t ed25519 -N '' -f $W/key; printf '#cloud-config\ndisable_root: false\nusers:\n- name: root\n  ssh_authorized_keys: ["%s"]\n' "$(cat $W/key.pub)" > $W/ud; cloud-localds $W/seed.iso $W/ud
vm() { ssh -i $W/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 "$@"; }
qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/b.qcow2,format=qcow2,if=virtio,discard=unmap -drive file=$W/seed.iso,format=raw,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -daemonize -pidfile $W/b.pid
for i in $(seq 60); do vm true 2>/dev/null && break; sleep 2; done; vm 'cloud-init status --wait >/dev/null 2>&1; df -h / | tail -1'; log "machine up"
tar -C $W -cf - kit | vm 'tar -C /root -xf -'; vm "bash /root/kit/provision.sh $D" > $W/prov.log 2>&1; grep -q ^PROVISIONED $W/prov.log || { tail -40 $W/prov.log; echo "FAIL: provision"; exit 1; }; log provisioned
vm 'rpm -q kernel 2>/dev/null; ls /boot/vmlinuz*; df -h / | tail -1'; vm 'bash /root/kit/clean.sh' >/dev/null 2>&1; for i in $(seq 60); do kill -0 $(cat $W/b.pid) 2>/dev/null || break; sleep 1; done
qemu-img convert -O qcow2 $W/b.qcow2 $W/$OUT; qemu-img check $W/$OUT | head -1; rm $W/b.qcow2; SHA=$(sha256sum $W/$OUT | cut -d' ' -f1); echo "disk bytes $(stat -c %s $W/$OUT) sha256 $SHA"; (zstd -q -15 -T3 --long=27 -f $W/$OUT -o $W/$OUT.zst) & Z=$!
run() { # run <n> <cpu> <memory> <overlay> [extra...] : like the Windows app
  local n=$1 c=$2 m=$3 o=$4; shift 4; local p=(5055 5056) l=listen k=10; [ $n = 2 ] && { p=(5057 5058); l=connect; k=20; }
  qemu-system-x86_64 -machine pc,hpet=off -m $m -smp 2 -accel kvm -cpu $c -drive file=$o,format=qcow2,if=virtio "$@" -netdev user,id=net0,hostfwd=tcp:127.0.0.1:${p[0]}-:5055,hostfwd=tcp:127.0.0.1:${p[1]}-:5056 -device virtio-net-pci,netdev=net0,mac=52:54:00:12:34:56 -netdev socket,id=lan0,$l=127.0.0.1:14300 -device virtio-net-pci,netdev=lan0,mac=52:54:00:12:34:$k -vnc 127.0.0.1:$n -monitor unix:$W/mon$n,server,nowait -serial none -daemonize -pidfile $W/v$n.pid; }
x() { python3 - "$1" "$2" <<'P'
import sys,json,urllib.request as u
try:
    r=json.loads(u.urlopen(u.Request('http://127.0.0.1:%s/tasks/exec'%sys.argv[1],json.dumps({'token':'sbx_t','lessonId':'rhcsa-1','command':sys.argv[2]}).encode()),timeout=60).read()); print(r.get('output','')); sys.exit(r.get('exitCode',1) or 0)
except Exception as e: print('ERR',type(e).__name__); sys.exit(99)
P
}
ck() { local n=$1; shift; local o; o=$(x "$@" 2>&1) && echo "ok   $n" || { bad "$n"; echo "$o" | tail -8; }; }
up() { local t=$(date +%s); for i in $(seq 150); do curl -s -m 2 http://127.0.0.1:$1/health | grep -q '"ok": *true' && { echo "terminal service of $1 ready after $(( $(date +%s)-t ))s"; return 0; }; sleep 1; done; bad "service $1 not ready"; return 1; }
down() { x $1 '(sleep 1; systemctl poweroff) >/dev/null 2>&1 & true' >/dev/null; for i in $(seq 60); do kill -0 $(cat $W/v$2.pid) 2>/dev/null || return 0; sleep 1; done; echo "slow power off"; kill $(cat $W/v$2.pid); sleep 1; }
ov() { qemu-img create -q -f qcow2 -F qcow2 -b $W/$OUT $1; }
ov $W/o1.qcow2; ov $W/o2.qcow2; qemu-img create -q -f qcow2 $W/d1.qcow2 5G; log "test machine 1"; run 1 host 3072 $W/o1.qcow2 -drive file=$W/d1.qcow2,format=qcow2,if=virtio; up 5055
x 5055 'cat /etc/os-release | head -2; uname -r; hostname; ip -br a; free -m | sed -n 2p; df -h / | tail -1; systemd-analyze; systemctl --failed --no-legend'
ck "no failed units" 5055 'test -z "$(systemctl --failed --no-legend)"'; ck "addresses ready" 5055 'ip -4 a | grep -q 192.168.50.10/24 && ip -4 a | grep -q 10.0.2.15'; ck "name vm1" 5055 '[ "$(hostname)" = vm1 ]'; ck internet 5055 'curl -sfI -m 15 https://cdn.edutime.az/demo/latest.yml >/dev/null'
if [ $D = alma ]; then ck "SELinux on" 5055 '[ $(getenforce) = Enforcing ] && setenforce 0 && [ $(getenforce) = Permissive ] && setenforce 1 && semanage port -a -t http_port_t -p tcp 8899 && semanage port -l | grep http_port_t | grep -q 8899'
  ck firewall 5055 'firewall-cmd --add-service=http --permanent && firewall-cmd --reload && firewall-cmd --list-services | grep -q http'; ck httpd 5055 'echo hi > /var/www/html/index.html; systemctl start httpd && curl -s localhost | grep -q hi'; ck podman 5055 'podman run --rm quay.io/podman/hello | grep -qi podman'
  ck "grub menu without serial" 5055 '! grep -q ttyS0 /proc/cmdline && ! grep -q crashkernel /proc/cmdline'; ck tuned 5055 'tuned-adm active'; ck "dnf install" 5055 'timeout 55 dnf -y -q install tcsh --setopt=install_weak_deps=False && rpm -q tcsh'; else ck apt 5055 'timeout 55 sh -c "apt-get update -qq && apt-get install -y -qq sl" && test -x /usr/games/sl'; fi
ck "LVM on an added disk" 5055 'pvcreate -y /dev/vdb && vgcreate vgt /dev/vdb && lvcreate -y -L 500M -n lv1 vgt && mkfs.xfs -q /dev/vgt/lv1 2>/dev/null || mkfs.ext4 -q /dev/vgt/lv1; mkdir -p /mnt/l && mount /dev/vgt/lv1 /mnt/l && lvextend -r -L +200M /dev/vgt/lv1 && df -m /mnt/l | tail -1'
ck nmcli 5055 'nmcli -t -f NAME,DEVICE con show --active | grep -q eth1 && nmcli con add type dummy ifname dum0 con-name dum0 ip4 172.20.1.5/24 && ip a show dum0 | grep -q 172.20.1.5 && nmcli con del dum0'
python3 $H/rh/term.py $W/kit/svc/vendor-pty-v15 5056 $D || bad "terminal test"
printf 'screendump %s/tty.ppm\n' $W | timeout 3 nc -U $W/mon1 >/dev/null 2>&1
log "second machine"; run 2 host 2048 $W/o2.qcow2; up 5057; ck "name vm2" 5057 '[ "$(hostname)" = vm2 ] && ip -4 a | grep -q 192.168.50.20/24'; ck "vm1 sees vm2" 5055 'ping -c2 -W2 vm2'; ck "vm2 sees vm1" 5057 'ping -c2 -W2 vm1'; ck "ssh vm2 to vm1 port" 5057 'timeout 5 bash -c "</dev/tcp/vm1/22"'
ck "NFS export on vm1" 5055 'mkdir -p /srv/share && echo from-vm1 > /srv/share/a && chmod 777 /srv/share && echo "/srv/share 192.168.50.0/24(rw,no_root_squash)" > /etc/exports && systemctl enable --now nfs-server && exportfs -ra && exportfs -v | grep -q share'
ck "NFS mount on vm2" 5057 'mkdir -p /mnt/n && timeout 30 mount -t nfs vm1:/srv/share /mnt/n && grep -q from-vm1 /mnt/n/a && echo from-vm2 > /mnt/n/b && showmount -e vm1 | grep -q share'; ck "file came back" 5055 'grep -q from-vm2 /srv/share/b'; ck "autofs on vm2" 5057 'umount /mnt/n; [ -d /etc/auto.master.d ] || mkdir /etc/auto.master.d; echo "/auto /etc/auto.t" > /etc/auto.master.d/t.autofs; echo "share -rw vm1:/srv/share" > /etc/auto.t; systemctl restart autofs && grep -q from-vm1 /auto/share/a'
x 5055 'echo keep > /root/keep; hostnamectl set-hostname my.lab.local' >/dev/null; down 5057 2; down 5055 1; log "older processor, second start"; run 1 Nehalem 2560 $W/o1.qcow2 -drive file=$W/d1.qcow2,format=qcow2,if=virtio; up 5055; ck "changes stay after a restart" 5055 'grep -q keep /root/keep && [ "$(hostname)" = my.lab.local ] && ip -4 a | grep -q 192.168.50.10 && exportfs -v | grep -q share && vgs vgt'; down 5055 1
if [ $D = alma ]; then log "400 questions: old and new disk"; run 1 host 3072 $W/oldvm.qcow2; up 5055; sleep 25; python3 $H/rh/quiz.py $W/kit/svc/tasks_questions.json 5055 $W/q.old; kill $(cat $W/v1.pid); sleep 2
  ov $W/o3.qcow2; run 1 host 3072 $W/o3.qcow2; up 5055; sleep 25; curl -s http://127.0.0.1:5055/health; echo; python3 $H/rh/quiz.py $W/kit/svc/tasks_questions.json 5055 $W/q.new; python3 -c "
import json;a=json.load(open('$W/q.old'));b=json.load(open('$W/q.new'));l=[k for k in a if a[k][2] and not b[k][2]];g=[k for k in a if b[k][2] and not a[k][2]];s=[k for k in a if a[k][0]!=b[k][0]]
print('worse on the new disk:',{k:(a[k],b[k]) for k in l});print('better:',g);print('different before the solution:',{k:(a[k],b[k]) for k in s});print('not accepted on either:',[k for k in a if not a[k][2] and not b[k][2]]);raise SystemExit(bool(l))" || bad "questions"; down 5055 1; fi
wait $Z; zstd -dcq --long=31 $W/$OUT.zst | sha256sum | grep -q $SHA && echo "archive unpacks to the same disk" || bad archive; echo "archive bytes $(stat -c %s $W/$OUT.zst) sha256 $(sha256sum $W/$OUT.zst | cut -d' ' -f1)"
apt-get install -y -qq netpbm >/dev/null 2>&1; pnmtopng $W/tty.ppm > $W/tty.png 2>/dev/null; chmod -R a+rX $W; [ $FAIL = 0 ] && { echo "ALL TESTS PASSED"; touch $W/passed; }; log done
