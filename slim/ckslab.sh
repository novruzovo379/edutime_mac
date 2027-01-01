#!/bin/bash
# ckslab.sh <lesson numbers> : trial of the CKS lessons on a fresh runner, like a student, without building the disk
H=$(dirname $(readlink -f $0)); W=/work; mkdir -p $W/m; FAIL=0; log() { echo "[$(date -u +%T)] $*"; }
rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /opt/hostedtoolcache/CodeQL & apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq qemu-utils zstd python3 >/dev/null 2>&1; wait
( curl -sf --retry 3 https://cdn.edutime.az/labs/exam-tasks-rhcsa-tools-v7.qcow2.zst | zstd -dcq --long=31 > $W/old.qcow2
modprobe nbd max_part=16; qemu-nbd -r -c /dev/nbd0 $W/old.qcow2; sleep 3; partprobe /dev/nbd0; sleep 1; mount -o ro,noload /dev/nbd0p1 $W/m; cp -r $W/m/opt/edutime-tasks /opt/; umount $W/m; qemu-nbd -d /dev/nbd0 >/dev/null; rm $W/old.qcow2 ) &
cp -r $H/ckslab $W/b; cd $W/b; echo '{"features":{"containerd-snapshotter":false}}' > /etc/docker/daemon.json; systemctl restart docker
NET=host bash images.sh ckslab > $W/images.txt 2>&1 || { tail -30 $W/images.txt | cut -c1-400; echo "FAIL: images"; exit 1; }; wait; log "images"; docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}'
K=$(sha256sum < /opt/edutime-tasks/tasks_questions.json | cut -d' ' -f1); openssl enc -d -aes-256-cbc -pbkdf2 -pass pass:$K -in $H/ckslab.enc | gzip -d > $W/lessons.json || { echo "cannot open the lessons"; exit 1; }
python3 -c "import json;d=json.load(open('$W/lessons.json'));json.dump({k:{'setup':v['setup']} for k,v in d.items()},open('/opt/edutime-tasks/devops_lessons.json','w'),ensure_ascii=False)"
python3 $H/rh/patch.py /opt/edutime-tasks/task_docker_service.py /opt/edutime-tasks/rhcsa-zshrc >/dev/null; python3 $H/ckslab/patch_devops.py /opt/edutime-tasks/task_docker_service.py || exit 1; cp devops_lab.py /opt/edutime-tasks/
sysctl -qw fs.inotify.max_user_instances=1024; export EDU_TRACK=ckslab EDU_LOCAL_K3S=0; python3 devops_lab.py bake > $W/bake.txt 2>&1 || { tail -60 $W/bake.txt | cut -c1-400; FAIL=1; }; log "bake"; du -sh /var/lib/edutime/cks/*; docker system df
if [ $FAIL = 0 ]; then
  pip3 list 2>/dev/null | grep -iE "^flask|^websockets" ; PYTHONPATH=/opt/edutime-tasks/vendor-pty-v15 python3 /opt/edutime-tasks/task_docker_service.py > $W/svc.txt 2>&1 &
  for i in $(seq 40); do curl -s -m 2 http://127.0.0.1:5055/health | grep -q ckslab && break; sleep 1; done; curl -s -m 3 http://127.0.0.1:5055/health | cut -c1-200; echo
  DETAIL=$W/detail.txt timeout ${LIMIT:-2400} python3 trylab.py 5055 $W/lessons.json $(printf 'ckslab-%s ' $*) 2>&1 | tee $W/r.txt; grep -q '^END bad 0' $W/r.txt || FAIL=1
  tail -5 $W/svc.txt | cut -c1-300 >> $W/detail.txt; for h in cp1 node1; do docker exec lab-$h bash -c 'echo "## $(hostname)"; crictl ps -a | head -40; journalctl -u kubelet -n 15 --no-pager | cut -c1-300; [ ! -f /var/log/falco.log ] || { echo falco; tail -n 8 /var/log/falco.log | cut -c1-400; journalctl -u falco-modern-bpf -n 15 --no-pager | cut -c1-300; }'; done >> $W/detail.txt 2>&1
fi
cat $W/bake.txt >> $W/detail.txt; openssl rand -hex 32 > $W/k; openssl enc -aes-256-cbc -pbkdf2 -pass file:$W/k -in $W/detail.txt -out $W/out.enc; openssl pkeyutl -encrypt -pubin -inkey $H/result-key.pub -in $W/k -out $W/key.enc; rm $W/k; chmod -R a+rX $W
[ $FAIL = 0 ] && echo "ALL TESTS PASSED"; log done
