#!/bin/bash
# inspect.sh : what the Red Hat practice disk is made of (names and versions only; the service files leave encrypted)
W=/work; mkdir -p $W/m; apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd >/dev/null 2>&1
curl -sf --retry 3 https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst | zstd -dcq --long=31 > $W/b.qcow2
qemu-img create -q -f qcow2 -F qcow2 -b $W/b.qcow2 $W/vm.qcow2; modprobe nbd max_part=16; qemu-nbd -c /dev/nbd0 $W/vm.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; mount /dev/nbd0p1 $W/m; M=$W/m
df -m $M | tail -1; du -sm $M/var/lib/* 2>/dev/null | sort -rn | head -4
ls -la $M/opt/edutime-tasks | cut -c1-120; ls $M/etc/netplan $M/etc/modules-load.d $M/etc/sysctl.d
echo "-- packages"; chroot $M apt-mark showmanual | tr '\n' ' '
tar -C $M/opt -czf $W/s.tgz --exclude='*.rpm' edutime-tasks; tar -C $M -czf $W/e.tgz etc/systemd/system etc/default etc/netplan etc/docker etc/modules-load.d etc/sysctl.d usr/local 2>/dev/null
mkdir -p $M/root/.ssh; ssh-keygen -q -t ed25519 -N '' -f $W/key; install -m600 $W/key.pub $M/root/.ssh/authorized_keys; umount $M; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1
qemu-system-x86_64 -machine pc,hpet=off -m 3072 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:5055-:5055 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none >/dev/null 2>&1 &
Q=$!; trap 'kill $Q 2>/dev/null' EXIT
vm() { ssh -i $W/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=4 root@127.0.0.1 "$@"; }
for i in $(seq 90); do curl -s -m 2 http://127.0.0.1:5055/health | grep -q '"ok"' && break; sleep 1; done; sleep 8
vm 'docker version -f "{{.Server.Version}}"; docker info -f "{{.Driver}} cgroup={{.CgroupVersion}} {{.CgroupDriver}}"; docker images; docker ps -a --format "{{.Names}} {{.Image}} {{.Status}}"; for i in $(docker images -q | sort -u); do echo "== $i"; docker inspect -f "{{json .Config.Cmd}} {{json .Config.Entrypoint}}" $i; done; ip -br a; losetup -a; lsmod | awk "{print \$1}" | tr "\n" " "; docker run --rm --entrypoint sh $(docker images -q | head -1) -c "cat /etc/redhat-release; rpm -qa | wc -l; ls /etc/yum.repos.d; ls -a /root"'
vm 'c=$(docker images -q | head -1); docker run --rm --entrypoint sh $c -c "rpm -qa --qf \"%{NAME} %{VERSION} %{VENDOR}\n\" | sort; echo ==FILES; cd /root; tar -cz .zshrc .p10k.zsh .bashrc .bash_profile .vimrc 2>/dev/null | base64 -w0"; echo; echo ==HISTORY; for i in $(docker images -q | sort -u); do docker history --no-trunc --format "{{.Size}} {{.CreatedBy}}" $i; done; for c in $(docker ps -q); do docker inspect $c; done' > $W/c.txt
tar -C $W -cf $W/all.tar s.tgz e.tgz c.txt; openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/all.tar -out $W/file.enc; openssl pkeyutl -encrypt -pubin -inkey slim/result-key.pub -in $W/k -out $W/key.enc; chmod a+r $W/*.enc; ls -l $W/file.enc
