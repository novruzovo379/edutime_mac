#!/bin/bash
# macdisk.sh <name> : opens one published disk read-only and lists what is inside. The list leaves locked.
N=$1; case $N in arm-cks) T=cks; U=mac/labs/cks-exam-arm64-v1;; arm-cka) T=cka; U=mac/labs/cka-exam-arm64-v1;; x86-cks) T=cks; U=labs/cks-exam-slim-v5;; x86-cka) T=cka; U=labs/cka-exam-slim-v3;; esac
H=$(dirname $(readlink -f $0)); W=/work; O=$W/o; mkdir -p $O $W/m; log() { echo "[$(date -u +%T)] $*"; }
uname -rm; ls -l /dev/kvm 2>&1; nproc; lscpu | grep -iE "model name|vendor"; free -g | sed -n 2p; df -h / /mnt | cat
apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-utils zstd systemd-container >/dev/null 2>&1; modprobe nbd max_part=8 && echo "nbd yes"; modinfo overlay br_netfilter ip_vs vxlan 2>/dev/null | grep ^name
log download; curl -sf --retry 3 https://cdn.edutime.az/$U.qcow2.zst | zstd -dcq --long=31 > $W/d.qcow2; log "unpacked $(stat -c %s $W/d.qcow2)"; qemu-img info $W/d.qcow2 | sed -n 2,5p
qemu-nbd -r -c /dev/nbd0 $W/d.qcow2; sleep 2; partprobe /dev/nbd0; sleep 1; lsblk -o NAME,SIZE,FSTYPE,LABEL /dev/nbd0
for p in $(lsblk -lnpo NAME,FSTYPE /dev/nbd0 | awk '$2=="ext4"{print $1}'); do mount -o ro,noload $p $W/m 2>/dev/null || mount -o ro $p $W/m; [ -d $W/m/opt ] && break; umount $W/m; done
M=$W/m; S=$M/opt/$T-simulator; df -m $M | tail -1; D=$M/var/lib/docker
{ cat $M/etc/os-release | head -3; ls $M/boot; chroot $M dpkg-query -W -f '${Package} ${Version}\n' 2>/dev/null || grep -A8 '^Package: \(docker-ce\|containerd.io\|linux-image.*\|docker.io\)$' $M/var/lib/dpkg/status; } > $O/os.txt 2>&1
(cd $S && find . -type f -size -3M -not -path '*/etcd/member/*' -printf '%m %s %p\n' | sort -k3 > $O/files.txt; find . -type f -size -3M -not -path '*/etcd/member/*' -print0 | sort -z | xargs -0 sha256sum > $O/sums.txt; find . -size +3M -printf '%s %p\n' > $O/big.txt; find . -type f -size -400k -not -path '*/etcd/member/*' -not -path '*/node_modules/*' -print0 | tar --null -T - -czf $O/files.tgz)
ls -la $M/var/lib/ | grep -i edutime > $O/marks.txt; ls $M/etc/systemd/system $M/etc/systemd/system/multi-user.target.wants > $O/units.txt; cat $M/etc/systemd/system/*sim* > $O/unit-sim.txt 2>/dev/null; cat $M/etc/default/grub $M/etc/fstab $M/etc/docker/daemon.json > $O/etc.txt 2>&1
cat $D/image/overlay2/repositories.json > $O/images.json; du -sm $D/* $D/volumes/* 2>/dev/null > $O/du.txt
for c in $D/containers/*/config.v2.json $D/volumes/*/_data/containers/*/config.v2.json; do python3 -c '
import json,sys
c=json.load(open(sys.argv[1])); print(sys.argv[1].split("/docker/",1)[1][:40],c["Name"],c["Config"]["Image"],c.get("Driver"),c["State"].get("Running"),c.get("RestartCount"))' $c; done > $O/containers.txt 2>&1
for v in $D/volumes/*/_data/image/overlay2/repositories.json; do echo "$v"; cat "$v"; echo; done > $O/inner-images.json
find $D/volumes -maxdepth 6 -type d -name 'io.containerd.content.v1.content' > $O/ctrd.txt; log "lists are there: $(wc -l < $O/files.txt) files, $(wc -l < $O/containers.txt) containers"
openssl rand -hex 32 > $W/k; tar -C $O -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k; chmod a+r $W/*.enc; ls -l $W/out.enc | awk '{print $5}'; log done
