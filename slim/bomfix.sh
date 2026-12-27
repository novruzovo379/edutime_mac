#!/bin/bash
# bomfix.sh : small extra file for the small CKS disk with updated practice tools, then boot tests on a throw-away copy.
# The payload and the test are locked with a file of the disk itself; the output leaves encrypted.
T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }
S=$W/cks-exam.qcow2; F=$W/cks-tools-v2.qcow2; prepare_host
log "download small disk"; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 > $S; [ $(stat -c %s $S) = 19322109952 ] || { echo "wrong disk size"; exit 1; }
cd $W; qemu-img create -q -f qcow2 -F qcow2 -b cks-exam.qcow2 $F; qemu-nbd -c /dev/nbd0 $F; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done
mkdir -p $W/m $W/p; mount -o noatime /dev/nbd0p1 $W/m; D=$W/m/opt/cks-simulator
K=$(sha256sum < $D/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1)
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/bomfix.enc | tar -xz -C $W/p || { echo "cannot open the payload"; exit 1; }
bash $W/p/prep.sh $W/m $W/p > $W/prep.txt 2>&1 || { echo "prepare step failed"; FAIL=1; }; cat $W/prep.txt >> $W/out.txt
N=0; for t in bom trivy; do
  for f in $D/starter_files/$t $(find $W/m/var/lib -path "*/usr/local/bin/$t" -type f 2>/dev/null); do cat $W/p/$t > $f; chmod 755 $f; N=$((N+1)); done; done; echo "tool copies updated: $N"; [ $N -ge 4 ] || bad "too few copies"
sync; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1; qemu-img check $F | head -1; cp $F $W/keep.qcow2
for r in first again; do
  echo "== $r"; [ $r = first ] && mk_vm $F; start_vm
  until_ok ssh 100 vm true; until_ok "web page" 300 web || bad web; until_ok "boot service" 400 bootdone || bad "boot service"; until_ok nodes 200 nodes || bad nodes; session || bad session
  [ $r = again ] && { vm "timeout 600 bash /opt/cks-simulator/pristine_reset.sh >/dev/null 2>&1; echo reset exit \$?"; until_ok "nodes after reset" 200 nodes || bad reset; }
  vm 'cat > /root/t.sh' < $W/p/test.sh; vm "bash /root/t.sh" >> $W/out.txt 2>&1 || bad "tool test ($r)"; stop_vm
done
openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/out.txt -out $W/out.enc; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/keep.qcow2 -out $W/file.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc
echo "file bytes $(stat -c %s $W/keep.qcow2) sha256 $(sha256sum $W/keep.qcow2 | cut -d' ' -f1)"; [ $FAIL = 0 ] && echo "ALL TESTS PASSED"; chmod a+r $W/*.enc; log done
