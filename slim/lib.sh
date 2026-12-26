# shared helpers; needs: T (cks|cka), run as root
W=/work; mkdir -p $W; NAME=$T-sim
case $T in
 cks) BASE_SHA=338d4e4429f82aabc5bcb1d12785107530f572c512ff5428bd9b11dd489fb981; OV=cks-panel-v5.qcow2; OV_SHA=27818ff73383d0cff72389c9848f98bc2a272ea6512bf9c6569d5ec03ef623c2;;
 cka) BASE_SHA=29834ec6e61b9aae5150aff95cedf763fd33335209fabf1c948797f8278d69f0; OV=cka-fix-v4.qcow2; OV_SHA=89900798a1ca2bf8dd3e1e2a61401fef066b7cf5d4d536253f1302bd74adc005;;
esac
log() { echo "[$(date -u +%T)] $*"; }
prepare_host() {
  rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache /usr/share/swift /usr/local/share/boost /opt/az /usr/local/share/powershell &
  docker image prune -af >/dev/null 2>&1 & 
  apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-system-x86 qemu-utils zstd p7zip-full >/dev/null 2>&1
  wait; modprobe nbd max_part=8 || true; ls -l /dev/kvm; nproc; free -g | sed -n 2p; df -h / /mnt | cat
}
fetch_base() {
  log "download base"; curl -sf --retry 3 https://cdn.edutime.az/labs/$T-exam.qcow2.zst | zstd -dcq --long=31 | tee $W/$T-exam.qcow2 | sha256sum > $W/base.sha
  grep -q $BASE_SHA $W/base.sha || { echo "BASE SHA MISMATCH"; exit 1; }; log "base ok $(stat -c %s $W/$T-exam.qcow2)"
}
fetch_overlay() { # the fixes come from the published demo installer
  mkdir -p $W/x; cd $W/x; curl -sf --retry 3 -o s.exe https://cdn.edutime.az/demo/EduTime-Demo-Setup.exe
  7z e -y s.exe '$PLUGINSDIR/app-64.7z' >/dev/null; 7z x -y app-64.7z -oapp >/dev/null
  f=$(find app -name $OV | head -1); if [ -z "$f" ]; then a=$(find app -name app.asar | head -1); npx -y @electron/asar@3 extract $a asar >/dev/null; f=$(find asar -name $OV | head -1); fi
  echo "$OV_SHA  $f" | sha256sum -c - && cp $f $W/$OV; cd /; rm -rf $W/x; }
mk_vm() { # mk_vm <backing file> : throw-away overlay with a temporary SSH key
  rm -f $W/vm.qcow2; [ -f $W/key ] || ssh-keygen -q -t ed25519 -N '' -f $W/key
  qemu-img create -q -f qcow2 -F qcow2 -b $1 $W/vm.qcow2; qemu-nbd -c /dev/nbd0 $W/vm.qcow2; for i in $(seq 20); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done
  mkdir -p $W/m; mount /dev/nbd0p1 $W/m; mkdir -p $W/m/root/.ssh; install -m600 $W/key.pub $W/m/root/.ssh/authorized_keys; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; }
vm() { ssh -i $W/key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 root@127.0.0.1 "$@"; }
start_vm() { # same devices as the Windows app
  sync; echo 3 > /proc/sys/vm/drop_caches; T0=$(date +%s.%N)
  qemu-system-x86_64 -machine pc -m 6144 -smp 4 -accel kvm -cpu host -drive file=$W/vm.qcow2,format=qcow2,if=virtio${DISC:-} -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8088-:80 -device virtio-net-pci,netdev=n0,mac=52:54:00:12:34:56 -display none -serial file:$W/serial.log -daemonize -pidfile $W/pid; }
stop_vm() { vm 'sync; systemctl poweroff' >/dev/null 2>&1 || true; for i in $(seq 90); do kill -0 $(cat $W/pid) 2>/dev/null || return 0; sleep 1; done; kill $(cat $W/pid); sleep 2; }
el() { awk -v a=$T0 -v b=$(date +%s.%N) 'BEGIN{printf "%.0f",b-a}'; }
until_ok() { # until_ok <label> <limit s> <command...>
  local l=$1 m=$2; shift 2; while :; do if "$@" >/dev/null 2>&1; then echo "  $l $(el)s"; return 0; fi; [ $(el) -gt $m ] && { echo "  $l NOT within ${m}s"; return 1; }; sleep 1; done; }
web() { curl -s -m 3 http://127.0.0.1:8088/ | grep -qi '<html\|<!doctype'; }
session() { curl -s -m 3 http://127.0.0.1:8088/api/session | grep -q '"state":"running"\|"state":"active"\|"state":"exam"'; }
nodes() { [ "$(vm "docker exec $NAME-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get nodes --no-headers" | grep -c ' Ready')" = 3 ]; }
shready() { vm "docker exec $NAME-k8s-env-1 test -f /shared/ready"; }
bootdone() { vm "systemctl show -p SubState $NAME-boot.service | grep -qE 'exited|dead' && journalctl -b -u $NAME-boot.service | grep -q '\[$T-boot\] Ready'"; }
