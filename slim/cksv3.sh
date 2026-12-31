#!/bin/bash
# cksv3.sh : boot the small CKS disk with the new add-on file and walk through the changed questions.
# The add-on and the test are locked with a file of the disk itself; the output leaves encrypted.
T=cks; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }
S=$W/cks-exam.qcow2; F=$W/cks-tools-v3.qcow2; prepare_host
log "download small disk"; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 > $S; [ $(stat -c %s $S) = 19322109952 ] || { echo "wrong disk size"; exit 1; }
qemu-nbd -r -c /dev/nbd0 $S; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mkdir -p $W/m; mount -o ro,noload /dev/nbd0p1 $W/m
K=$(sha256sum < $W/m/opt/cks-simulator/banks/cks-mock-01/q11/solution.md | cut -d' ' -f1); umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/cksv3.enc | tar -xz -C $W || { echo "cannot open the payload"; exit 1; }
cd $W; qemu-img check $F | head -1; mk_vm $F
run() { vm 'cat > /root/t.sh' < $W/t3.sh; log "test: $1"; vm "bash /root/t.sh $1" >> $W/out.txt 2>&1 && echo "  $1 passed" || bad "$1"; }
boot() { start_vm; until_ok ssh 120 vm true; until_ok "web page" 300 web || bad web; until_ok "boot service" 900 bootdone || bad "boot service"; until_ok nodes 240 nodes || bad nodes; }
echo "== first start"; boot; session || bad session; run full
echo "== after a restart"; stop_vm; boot; run kept
echo "== after a reset"; vm "timeout 900 bash /opt/cks-simulator/pristine_reset.sh >/dev/null 2>&1; echo reset exit \$?"; until_ok "nodes after reset" 240 nodes || bad reset; run untouched; stop_vm
grep -cE '^>>> OK' $W/out.txt | sed 's/^/checks as expected: /'; grep -cE '^>>> BAD' $W/out.txt | sed 's/^/checks not as expected: /'
openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/out.txt -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; chmod a+r $W/out.enc $W/key.enc
[ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done
