#!/bin/bash
# ckq.sh <question> : boot the published small CKS disk and run an encrypted test for one question.
# The test is locked with a file of the disk itself; the output leaves encrypted.
T=cks; . $(dirname $(readlink -f $0))/lib.sh; H=$(dirname $(readlink -f $0)); prepare_host >/dev/null 2>&1
S=$W/base.qcow2; log download; curl -sf --retry 3 https://cdn.edutime.az/labs/cks-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 > $S; ls -l $S
mk_vm $S; start_vm; until_ok ssh 100 vm true; until_ok "boot service" 400 bootdone; until_ok nodes 200 nodes
K=$(vm "cat /opt/cks-simulator/banks/cks-mock-01/q11/solution.md" | sha256sum | cut -d' ' -f1)
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/ckq.enc -out $W/t.sh || { echo "cannot open the test"; }
vm 'cat > /root/t.sh' < $W/t.sh; log "test starts"; vm "bash /root/t.sh $1" > $W/out.txt 2>&1; log "test ended, $(wc -l < $W/out.txt) lines"
openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/out.txt -out $W/file.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; chmod a+r $W/*.enc
