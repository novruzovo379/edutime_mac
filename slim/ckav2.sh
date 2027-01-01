#!/bin/bash
# ckav2.sh : builds the CKA disk again with the corrected files and looks at it like a student. The files are locked with a file of the disk itself.
T=cka; H=$(dirname $(readlink -f $0)); . $H/lib.sh; FAIL=0; bad() { echo "FAIL: $*"; FAIL=1; }; P=$W/p; O=$W/o; mkdir -p $P $O $W/m; prepare_host; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq zerofree >/dev/null 2>&1
S=$W/cka-exam.qcow2; D=$W/cka-exam-slim-v3.qcow2; log "download"; curl -sf --retry 3 https://cdn.edutime.az/labs/cka-exam-slim-v1.qcow2.zst | zstd -dcq --long=31 > $S; [ $(stat -c %s $S) = 23570350080 ] || { echo "wrong disk size"; exit 1; }
qemu-nbd -r -c /dev/nbd0 $S; for i in $(seq 40); do [ -b /dev/nbd0p1 ] && break; partprobe /dev/nbd0 2>/dev/null; sleep .5; done; mount -o ro,noload /dev/nbd0p1 $W/m
K=$(sha256sum < $W/m/opt/cka-simulator/banks/cka-mock-01/q01/solution.md | cut -d' ' -f1); umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; sleep 1
openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/ckav2.enc | tar -xz -C $P || { echo "cannot open the payload"; exit 1; }; . $P/settings
log build; [ "$UPLOAD" = yes ] || export QUICK=1; timeout -k 30 1800 bash $P/scripts/build-cka-disk.sh $S $D $P/changes > $O/build.txt 2>&1 || bad build; grep -E '^\[|STOPPED|not ' $O/build.txt | cut -c1-200
if [ $FAIL = 0 ]; then
  mk_vm $D; start_vm; until_ok ssh 200 vm true; until_ok "web page" 300 web; until_ok "boot service done" 600 bootdone || bad boot; C=cka-sim-desktop-1
  mkdir -p $W/pp; cd $W/pp; npm init -y >/dev/null; PUPPETEER_SKIP_DOWNLOAD=1 npm i puppeteer-core@23 >/dev/null 2>&1; cp $H/ckaview.js .
  node ckaview.js $O 1920 1080 full || bad view; node ckaview.js $O 1366 700 small || bad view
  # Firefox by the command of its icon, then the title of its window
  vm "docker exec $C touch /tmp/mark"
  vm "docker exec -d -u candidate -e DISPLAY=:1 -e HOME=/home/candidate $C bash -c 'cd; f=\$(ls ~/Desktop/*irefox*.desktop | head -1); \$(sed -n \"s/^Exec=//p\" \$f | sed \"s/ %[uU]//\") > /tmp/ff.log 2>&1'"
  t=$(date +%s); while :; do vm "docker exec $C bash -c 'find /home/candidate -name places.sqlite-wal -newer /tmp/mark -print0 | xargs -0 -r grep -lai \"kubernetes.io/docs\" | grep -q .'" && { echo "OK  Firefox opened the page after $(( $(date +%s)-t ))s"; break; }; [ $(( $(date +%s)-t )) -gt 90 ] && { bad "Firefox opened no page"; break; }; sleep 2; done; sleep 5
  node ckaview.js $O 1920 1080 firefox || bad view
  for u in https://kubernetes.io/docs/home/ https://helm.sh/docs/ https://gateway-api.sigs.k8s.io/ https://github.com https://docs.tigera.io/ https://argoproj.github.io/argo-helm/index.yaml https://cert-manager.io/docs/ https://www.google.com; do r=$(vm "docker exec $C curl -s -L -o /dev/null -m 15 -x http://docs-proxy:3128 -w '%{http_code}' $u"); [ "$r" = 200 ] && echo "OK  $u" || bad "$u $r"; done
  vm "docker exec $C cat /tmp/ff.log | tail -30" > $O/ff.txt 2>&1
  [ ! -f $P/tests/run.sh ] || { . $P/tests/run.sh; questions; }; stop_vm
fi
ls -l $D $D.zst 2>/dev/null | awk '{print $5,$9}'; openssl rand -hex 32 > $W/k; tar -C $O -cz . | openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k; chmod a+r $W/*.enc
[ "$UPLOAD" != yes ] || { zstd -dcq --long=31 $D.zst | cmp - $D && echo "archive unpacks to the same disk" || bad "archive"; }
[ $FAIL = 0 ] && { echo "ALL TESTS PASSED"; touch $W/passed; }; log done
