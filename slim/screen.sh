#!/bin/bash
# screen.sh <vm1|vm2> : what the graphical console of the Red Hat practice disk shows
V=$1; W=/work; mkdir -p $W/out $W/m; apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd netpbm socat >/dev/null 2>&1
curl -sf --retry 3 https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst | zstd -dcq --long=31 > $W/b.qcow2
modprobe nbd max_part=16; qemu-nbd -r -c /dev/nbd0 $W/b.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; mount -o ro,noload /dev/nbd0p1 $W/m; M=$W/m
echo "issue: $(tr '\n' '|' < $M/etc/issue)"; ls $M/etc/systemd/system | tr '\n' ' '; echo
for f in $(ls -d $M/etc/systemd/system/*getty*/* $M/etc/systemd/system/*vnc* $M/etc/systemd/system/*edu* $M/etc/systemd/system/*console* 2>/dev/null); do [ -f $f ] && { echo "--- ${f#$M}"; head -40 $f | cut -c1-200; }; done
for f in $(grep -rlE 'tty1|34:20|vm2' $M/usr/local/bin $M/usr/local/sbin $M/opt/edutime-tasks $M/etc/profile.d $M/root/.bashrc $M/root/.profile 2>/dev/null | grep -vE '\.pyc|vendor|index.html' | head -8); do echo "--- ${f#$M}"; [ $(wc -l < $f) -lt 90 ] && cut -c1-200 $f || grep -nE "tty1|34:20|vm2|docker (run|exec)" $f | cut -c1-200 | head -40; done
umount $M; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; mac=34:10; [ $V = vm2 ] && mac=34:20
qemu-img create -q -f qcow2 -F qcow2 -b $W/b.qcow2 $W/vm.qcow2
qemu-system-x86_64 -machine pc,hpet=off -m 3072 -smp 2 -accel kvm -cpu Nehalem -drive file=$W/vm.qcow2,format=qcow2,if=virtio -netdev user,id=n0 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -netdev socket,id=lan0,listen=127.0.0.1:14300 -device virtio-net-pci,netdev=lan0,mac=52:54:00:12:$mac -display none -vga std -monitor unix:$W/mon,server,nowait &
hmp() { echo "$1" | socat - unix-connect:$W/mon >/dev/null; sleep 1; }; key() { for k in $1; do hmp "sendkey $k"; done; }
shot() { hmp "screendump $W/s.ppm"; pnmtopng $W/s.ppm > $W/out/$1.png 2>/dev/null; }
sleep 12; shot boot; sleep 45; shot console; key "ret u n a m e spc minus a ret"; sleep 1; key "c a t spc slash e t c slash o s minus r e l e a s e ret"; sleep 2; shot typed; hmp quit; ls -l $W/out
