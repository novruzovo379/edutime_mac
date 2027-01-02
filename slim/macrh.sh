#!/bin/bash
# macrh.sh <build|basic|reset|quiz> <alma|ubuntu> : AlmaLinux 9 and Ubuntu 24.04 practice machines for the Mac from the official ARM images, the same as in the Windows app.
# No hardware acceleration on these runners, the processor is emulated. The lesson files are locked with a file of the present Mac disk; the disk goes from job to job locked with PASS.
WHAT=$1 D=$2; R=$(dirname $(readlink -f $0)); W=/work; H=$W/p; O=$W/o; mkdir -p $W/m $H $O; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; log() { echo "[$(date -u +%T)] $*"; }
OUT=exam-tasks-$([ $D = alma ] && echo alma9 || echo ubuntu24)-arm64-v1.qcow2; trap 'kill $(cat $W/*.pid 2>/dev/null) 2>/dev/null' EXIT
apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-arm qemu-efi-aarch64 qemu-utils zstd xorriso netcat-openbsd imagemagick tesseract-ocr >/dev/null 2>&1; modprobe nbd max_part=16
curl -sf --retry 3 https://cdn.edutime.az/mac/labs/exam-tasks-rhcsa-arm64-v3.qcow2.zst | tee >(sha256sum > $W/old.sha) | zstd -dcq --long=31 > $W/old.qcow2; sleep 1; grep -qi 8A13BD4C49C3956CE28A46CF21AF30552882DBBBE690E3BAD68BE89C8D4C76F8 $W/old.sha || { echo "the present disk has another checksum"; exit 1; }
qemu-nbd -r -c /dev/nbd0 $W/old.qcow2; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mount -o ro,noload /dev/nbd0p1 $W/m; K=$(sha256sum < $W/m/opt/edutime-tasks/tasks_questions.json | cut -d' ' -f1); umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null
[ $WHAT = quiz ] || rm $W/old.qcow2; openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $R/macrh.enc | tar -xz -C $H || { echo "cannot open the files"; exit 1; }; log "files $(df -h / | tail -1)"
build() {
if [ $D = alma ]; then U=https://repo.almalinux.org/almalinux/9/cloud/aarch64/images; I=AlmaLinux-9-GenericCloud-ext4-latest.aarch64.qcow2; SUM=CHECKSUM; else U=https://cloud-images.ubuntu.com/noble/current; I=noble-server-cloudimg-arm64.img; SUM=SHA256SUMS; fi
OUT=exam-tasks-$([ $D = alma ] && echo alma9 || echo ubuntu24)-arm64-v1.qcow2; cd $W
curl -sf --retry 3 -O $U/$I && curl -sf $U/$SUM | grep "[ *]$I\$" | sha256sum -c - || { echo "FAIL: official image checksum"; exit 1; }
qemu-img resize -q $I 20G; ssh-keygen -q -t ed25519 -N '' -f $W/key; mkdir seed; printf 'instance-id: b1\n' > seed/meta-data; printf '#cloud-config\ndisable_root: false\nusers:\n- name: root\n  ssh_authorized_keys: ["%s"]\n' "$(cat $W/key.pub)" > seed/user-data; xorriso -as mkisofs -quiet -V cidata -J -r -o seed.iso seed 2>/dev/null
vm() { ssh -i $W/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=20 -o ServerAliveInterval=20 root@127.0.0.1 "$@"; }
cp /usr/share/AAVMF/AAVMF_VARS.fd vars.fd
qemu-system-aarch64 -machine virt -m 8192 -smp 4 -accel tcg,thread=multi,tb-size=512 -cpu max -drive if=pflash,format=raw,readonly=on,file=/usr/share/AAVMF/AAVMF_CODE.no-secboot.fd -drive if=pflash,format=raw,file=vars.fd -drive file=$I,format=qcow2,if=virtio,discard=unmap,detect-zeroes=unmap,cache=unsafe -drive file=seed.iso,format=raw,if=virtio,readonly=on -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22 -device virtio-net-pci,netdev=n0 -display none -monitor none -serial file:$W/serial.log -pidfile b.pid -daemonize
for i in $(seq 120); do vm true 2>/dev/null && break; sleep 5; done; vm true || { tail -c 2000 serial.log; echo "FAIL: no ssh"; exit 1; }; vm 'cloud-init status --wait >/dev/null 2>&1; df -h / | tail -1; uname -r'; log "machine up"
tar -C $H -cf - kit-$D | vm 'mkdir -p /root/kit && tar -C /root/kit --strip-components=1 -xf -'
vm "setsid nohup bash /root/kit/provision.sh $D > /root/prov.log 2>&1 < /dev/null & sleep 1"
while sleep 15; do vm 'grep -q ^PROVISIONED /root/prov.log || ! pgrep -f kit/provision.sh >/dev/null' 2>/dev/null && break; done; vm 'cat /root/prov.log' > $O/prov.log; grep -q ^PROVISIONED $O/prov.log || { tail -30 $O/prov.log; echo "FAIL: provision"; exit 1; }; log provisioned
vm 'rm -f /root/prov.log; rpm -q kernel 2>/dev/null; ls /boot/vmlinuz*; df -h / | tail -1; cat /proc/cmdline'; vm 'bash /root/kit/clean.sh' >/dev/null 2>&1; for i in $(seq 120); do kill -0 $(cat b.pid) 2>/dev/null || break; sleep 2; done
qemu-img convert -O qcow2 $I $OUT; rm $I; qemu-img check $OUT | head -1; echo "disk bytes $(stat -c %s $OUT) sha256 $(sha256sum $OUT | cut -d' ' -f1)"; nice zstd -q -15 -T3 --long=27 -f $OUT -o $OUT.zst; echo "archive bytes $(stat -c %s $OUT.zst) sha256 $(sha256sum $OUT.zst | cut -d' ' -f1)"; log BUILT

}
run() { # run <n> <cpu> <memory> <overlay> [extra...] : like the Windows app
  local n=$1 c=$2 m=$3 o=$4; shift 4; local p=(5055 5056) l=listen k=10; [ $n = 2 ] && { p=(5057 5058); l=connect; k=20; }
  cp /usr/share/AAVMF/AAVMF_VARS.fd $W/vars$n.fd; qemu-system-aarch64 -machine virt -m $m -smp ${CPUS:-2} -accel tcg,thread=multi,tb-size=384 -cpu max -boot menu=on,splash-time=0 -global virtio-net-pci.romfile= -drive if=pflash,format=raw,readonly=on,file=/usr/share/AAVMF/AAVMF_CODE.no-secboot.fd -drive if=pflash,format=raw,file=$W/vars$n.fd -drive file=$o,format=qcow2,if=virtio,cache=unsafe "$@" -netdev user,id=net0${RES:-},hostfwd=tcp:0.0.0.0:${p[0]}-:5055,hostfwd=tcp:0.0.0.0:${p[1]}-:5056 -device virtio-net-pci,netdev=net0,mac=52:54:00:12:34:$((55+n)) -netdev socket,id=lan0,$l=127.0.0.1:14300 -device virtio-net-pci,netdev=lan0,mac=52:54:00:12:34:$k -device virtio-gpu-pci -device qemu-xhci -device usb-kbd -device usb-tablet -display none -vnc 127.0.0.1:$n -monitor unix:$W/mon$n,server,nowait -serial none -pidfile $W/v$n.pid -daemonize; }
x() { python3 - "$1" "$2" <<'P'
import sys,json,urllib.request as u
try:
    r=json.loads(u.urlopen(u.Request('http://127.0.0.1:%s/tasks/exec'%sys.argv[1],json.dumps({'token':'sbx_t','lessonId':'rhcsa-1','command':sys.argv[2]}).encode()),timeout=300).read()); print(r.get('output','')); sys.exit(r.get('exitCode',1) or 0)
except Exception as e: print('ERR',type(e).__name__); sys.exit(99)
P
}
ck() { local n=$1; shift; local o; o=$(x "$@" 2>&1) && echo "ok   $n" || { bad "$n"; echo "$o" | tail -8; }; }
up() { local t=$(date +%s); for i in $(seq 500); do curl -s -m 2 http://127.0.0.1:$1/health | grep -q '"ok": *true' && { echo "terminal service of $1 ready after $(( $(date +%s)-t ))s"; return 0; }; sleep 1; done; bad "service $1 not ready"; return 1; }
down() { x $1 '(sleep 1; systemctl poweroff) >/dev/null 2>&1 & true' >/dev/null; for i in $(seq 60); do kill -0 $(cat $W/v$2.pid) 2>/dev/null || return 0; sleep 1; done; echo "slow power off"; kill $(cat $W/v$2.pid); sleep 1; }
ov() { qemu-img create -q -f qcow2 -F qcow2 -b $W/$OUT $1; }
basic() {
ov $W/o1.qcow2; ov $W/o2.qcow2; qemu-img create -q -f qcow2 $W/d1.qcow2 5G; log "test machine 1"; run 1 host 3072 $W/o1.qcow2 -drive file=$W/d1.qcow2,format=qcow2,if=virtio; up 5055
x 5055 'cat /etc/os-release | head -2; uname -r; hostname; ip -br a; free -m | sed -n 2p; df -h / | tail -1; systemd-analyze; systemctl --failed --no-legend'
ck "no failed units" 5055 'test -z "$(systemctl --failed --no-legend)"'; ck "addresses ready" 5055 'ip -4 a | grep -q 192.168.50.10/24 && ip -4 a | grep -q 10.0.2.15'; ck "name vm1" 5055 '[ "$(hostname)" = vm1 ]'; ck internet 5055 'curl -sfI -m 15 https://cdn.edutime.az/demo/latest.yml >/dev/null'
if [ $D = alma ]; then ck "SELinux on" 5055 '[ $(getenforce) = Enforcing ] && setenforce 0 && [ $(getenforce) = Permissive ] && setenforce 1 && semanage port -a -t http_port_t -p tcp 8899 && semanage port -l | grep http_port_t | grep -q 8899'
  ck firewall 5055 'firewall-cmd --add-service=http --permanent && firewall-cmd --reload && firewall-cmd --list-services | grep -q http'; ck httpd 5055 'echo hi > /var/www/html/index.html; systemctl start httpd && curl -s localhost | grep -q hi'; ck podman 5055 'podman run --rm quay.io/podman/hello | grep -qi podman'
  ck "grub menu without serial" 5055 '! grep -q ttyS0 /proc/cmdline && ! grep -q crashkernel /proc/cmdline'; ck tuned 5055 'tuned-adm active'; t=$(date +%s); x 5055 'systemd-run -q sh -c "dnf -y install tcsh --setopt=install_weak_deps=False > /root/dnf.log 2>&1; echo exit \$? >> /root/dnf.log"'; for i in $(seq 180); do x 5055 'rpm -q tcsh || grep -q ^exit /root/dnf.log' >/dev/null && break; sleep 5; done; ck "dnf install" 5055 'rpm -q tcsh || { tail -12 /root/dnf.log; uptime; false; }'; echo "  took $(( $(date +%s)-t ))s"; else t=$(date +%s); x 5055 'systemd-run -q sh -c "apt-get update > /root/apt.log 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y sl >> /root/apt.log 2>&1"'; for i in $(seq 250); do x 5055 'test -x /usr/games/sl' >/dev/null && break; sleep 3; done; ck apt 5055 'test -x /usr/games/sl && apt-get check -qq || { tail -8 /root/apt.log; false; }'; echo "  took $(( $(date +%s)-t ))s"; fi
ck "LVM on an added disk" 5055 'pvcreate -y /dev/vdb && vgcreate vgt /dev/vdb && lvcreate -y -L 500M -n lv1 vgt && mkfs.xfs -q /dev/vgt/lv1 2>/dev/null || mkfs.ext4 -q /dev/vgt/lv1; mkdir -p /mnt/l && mount /dev/vgt/lv1 /mnt/l && lvextend -r -L +200M /dev/vgt/lv1 && df -m /mnt/l | tail -1'
ck nmcli 5055 'nmcli -t -f NAME,DEVICE con show --active | grep -q eth1 && nmcli con add type dummy ifname dum0 con-name dum0 ip4 172.20.1.5/24 && nmcli con up dum0 && ip a show dum0 | grep -q 172.20.1.5 && nmcli con del dum0'
python3 $H/term.py $W/kit/svc/vendor-pty-v15 5056 $D || bad "terminal test"
x 5055 'chvt 1' >/dev/null; sleep 1; printf 'screendump %s/tty.ppm\n' $W | timeout 3 nc -U $W/mon1 >/dev/null 2>&1
python3 -c "d=open('$W/tty.ppm','rb').read()[20:];n=sum(b>100 for b in d);print('console picture, bright bytes',n);raise SystemExit(n<800)" || bad 'console is empty'
log "second machine"; run 2 host 2048 $W/o2.qcow2; up 5057; ck "name vm2" 5057 '[ "$(hostname)" = vm2 ] && ip -4 a | grep -q 192.168.50.20/24'; ck "vm1 sees vm2" 5055 'ping -c2 -W5 vm2'; ck "vm2 sees vm1" 5057 'ping -c2 -W5 vm1'; ck "ssh vm2 to vm1 port" 5057 'timeout 20 bash -c "</dev/tcp/vm1/22"'
ck "NFS export on vm1" 5055 'mkdir -p /srv/share && echo from-vm1 > /srv/share/a && chmod 777 /srv/share && echo "/srv/share 192.168.50.0/24(rw,no_root_squash)" > /etc/exports && systemctl enable --now nfs-server && exportfs -ra && exportfs -v | grep -q share'
NF=$FAIL; ck "NFS mount on vm2" 5057 'mkdir -p /mnt/n && timeout 90 mount -t nfs vm1:/srv/share /mnt/n && grep -q from-vm1 /mnt/n/a && echo from-vm2 > /mnt/n/b && showmount -e vm1 | grep -q share'; ck "file came back" 5055 'grep -q from-vm2 /srv/share/b'; ck "autofs on vm2" 5057 'umount /mnt/n; [ -d /etc/auto.master.d ] || mkdir /etc/auto.master.d; echo "/auto /etc/auto.t" > /etc/auto.master.d/t.autofs; echo "share -rw vm1:/srv/share" > /etc/auto.t; systemctl restart autofs && grep -q from-vm1 /auto/share/a'
if [ $NF != $FAIL ]; then x 5055 "firewall-cmd --get-active-zones; firewall-cmd --list-all; ss -ltn; dmesg | grep -iE 'nfsd|denied' | tail -5; ausearch -m avc -ts recent | tail -8 | cut -c1-300"; x 5057 "timeout 15 mount -v -t nfs vm1:/srv/share /mnt/n 2>&1; timeout 3 bash -c '</dev/tcp/vm1/2049' && echo port open; getent hosts vm1; dmesg | tail -5; mount | grep nfs; ausearch -m avc -ts recent | tail -8 | cut -c1-300"; fi
x 5055 'echo keep > /root/keep; hostnamectl set-hostname my.lab.local' >/dev/null; down 5057 2; down 5055 1; log "older processor, second start"; run 1 Nehalem 2560 $W/o1.qcow2 -drive file=$W/d1.qcow2,format=qcow2,if=virtio; up 5055; ck "changes stay after a restart" 5055 'grep -q keep /root/keep && [ "$(hostname)" = my.lab.local ] && ip -4 a | grep -q 192.168.50.10 && exportfs -v | grep -q share && vgs vgt'; down 5055 1
log "NFS without internet, 4 fresh pairs"; RES=,restrict=on
for r in 1 2; do for n in 1 2; do rm -f $W/p$n.qcow2; ov $W/p$n.qcow2; run $n host 2048 $W/p$n.qcow2; done; up 5055; up 5057; x 5055 'mkdir -p /srv/share && echo from-vm1 > /srv/share/a && chmod 777 /srv/share && echo "/srv/share 192.168.50.0/24(rw,no_root_squash)" > /etc/exports && systemctl enable --now nfs-server' >/dev/null
  t=$(date +%s%N); NF=$FAIL; ck "pair $r: mount, read, write, list" 5057 'mkdir -p /mnt/n && mount -t nfs vm1:/srv/share /mnt/n && grep -q from-vm1 /mnt/n/a && echo b > /mnt/n/b && ls -l /mnt/n && umount /mnt/n'; echo "  took $(( ($(date +%s%N)-t)/1000000 )) ms"
  if [ $NF != $FAIL ]; then x 5057 'ps axo pid,stat,wchan:30,args | grep -E "nfs|mount" | head; dmesg | tail -5; ss -tn | tail -5'; x 5055 'ss -tn | tail -5; dmesg | tail -5; firewall-cmd --list-all 2>&1 | head -12'; fi; kill $(cat $W/v1.pid $W/v2.pid); sleep 2; done; RES=

}
reset() { # the student loses the root password and resets it from the boot menu; "norelabel" = the step "touch /.autorelabel" is forgotten (only reported)
  for h in relabel $([ $D = alma ] && echo norelabel); do ov $W/o1.qcow2; log "password reset: $h"; run 1 host 3072 $W/o1.qcow2; node $H/reset.mjs $D $W $h > $O/$h.txt 2>&1; rc=$?; cat $O/$h.txt; [ $rc = 0 ] || [ $h = norelabel ] || bad "password reset"; kill $(cat $W/v1.pid); sleep 3; done; }
quiz() { # every practical task of the 17 lessons on the present Mac disk and on the new machine
  qemu-img create -q -f qcow2 -F qcow2 -b $W/old.qcow2 $W/oldvm.qcow2; run 1 host 3072 $W/oldvm.qcow2; up 5055; sleep 60; python3 $H/quiz.py $H/kit-$D/svc/tasks_questions.json 5055 $W/q.old; kill $(cat $W/v1.pid); sleep 3
  ov $W/o3.qcow2; run 1 host 3072 $W/o3.qcow2; up 5055; sleep 60; python3 $H/quiz.py $H/kit-$D/svc/tasks_questions.json 5055 $W/q.new; cp $W/q.old $W/q.new $O/; python3 -c "
import json;a=json.load(open('$W/q.old'));b=json.load(open('$W/q.new'));l=[k for k in a if a[k][2] and not b.get(k,[0,0,0])[2]]
print('accepted on the old disk but not on the new one:',{k:(a[k],b.get(k)) for k in l});print('better:',len([k for k in a if b.get(k,[0,0,0])[2] and not a[k][2]]));raise SystemExit(bool(l))" || bad "questions"; }
cd $W
if [ $WHAT = build ]; then (build); [ -s $W/$OUT.zst ] && zstd -dcq --long=31 $W/$OUT.zst | cmp - $W/$OUT || bad build; [ $FAIL = 0 ] && openssl enc -aes-256-cbc -pbkdf2 -pass env:PASS -in $W/$OUT.zst -out $W/disk.enc
else openssl enc -d -aes-256-cbc -pbkdf2 -pass env:PASS -in $W/disk.enc -out $W/$OUT.zst && zstd -dcq --long=31 $W/$OUT.zst > $W/$OUT || bad "no disk"; mkdir -p $W/kit; cp -r $H/kit-$D/svc $W/kit/svc; [ $FAIL = 0 ] && $WHAT; fi
cp $W/tty.ppm $O/ 2>/dev/null; chmod -R a+rX $W; [ $FAIL = 0 ] && { echo "ALL TESTS PASSED"; touch $W/passed; }; log done; sleep 1
