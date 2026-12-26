#!/bin/bash
T=$1; . $(dirname $(readlink -f $0))/lib.sh
prepare_host; fetch_base; fetch_overlay; log ready to boot
s=$(date +%s); sha256sum $W/$T-exam.qcow2 >/dev/null; echo "hash of the whole base: $(( $(date +%s)-s ))s"
for n in 1 2 3; do echo "== boot $n"; mk_vm $W/$OV; start_vm
  until_ok "web page" 900 web; until_ok "ssh" 900 vm true; until_ok "shared/ready" 900 shready; until_ok "3 nodes Ready" 900 nodes; until_ok "boot service done" 1200 bootdone
  curl -s -m 5 http://127.0.0.1:8088/api/session | grep -o '"state":"[a-z]*"'
  [ $n = 3 ] || stop_vm; done
echo "== boot detail"; vm "systemd-analyze; systemd-analyze blame | head -12; systemctl cat $NAME-boot.service | grep -vE '^#'; journalctl -b -o short-monotonic -u $NAME-boot.service | cut -c1-160 | tail -30; docker logs --timestamps --since 20m $NAME-k8s-env-1 2>&1 | grep -E 'boot|phase|dockerd up|ready' | cut -c1-170 | tail -30"
echo "== pods"; vm "docker exec $NAME-k8s-env-1 kubectl --kubeconfig=/shared/kubeconfig get pods -A --no-headers" | awk '{print $4}' | sort | uniq -c
echo "== space"; vm 'df -h /; docker system df; docker images --format "{{.Size}}\t{{.Repository}}:{{.Tag}}"; docker ps -as --format "{{.Size}}\t{{.Names}}\t{{.Status}}"; echo "-- dirs over 150 MB"; du -xm --max-depth=5 / 2>/dev/null | awk "\$1>150" | sort -rn | head -70; echo "-- volumes"; du -sm /var/lib/docker/volumes/* | sort -rn | head -12; echo "-- files over 100 MB"; find / -xdev -type f -size +100M -printf "%s %p\n" 2>/dev/null | sort -rn | head -40 | cut -c1-200; swapon --show; journalctl --disk-usage'
echo "== inner"; vm "docker exec $NAME-k8s-env-1 sh -c 'docker system df; docker images --format \"{{.Size}} {{.Repository}}:{{.Tag}}\"; docker ps -as --format \"{{.Size}} {{.Names}}\"; ls -la /opt/sim/images 2>/dev/null; for n in sim-control-plane sim-worker compute-0; do echo -- \$n; docker exec \$n du -xm --max-depth=1 /var/lib/containerd 2>/dev/null | sort -rn | head -4; docker exec \$n crictl images 2>/dev/null; done'"
echo "== duplicate files over 5 MB"; vm 'find / -xdev -type f -size +5M -not -path "/proc/*" -printf "%s %p\n" 2>/dev/null | sort -n | awk "{c[\$1]++; if(c[\$1]==2) print \$1}" > /tmp/s; find / -xdev -type f -size +5M -printf "%s %i %p\n" 2>/dev/null | awk "NR==FNR{a[\$1]=1;next} \$1 in a && !(\$2 in i){i[\$2]=1; \$1=\"\";\$2=\"\"; sub(/^ +/,\"\"); print}" /tmp/s - | tr "\n" "\0" | xargs -0 md5sum 2>/dev/null | sort > /tmp/d; stat -c "%s" / >/dev/null; awk "{print \$1}" /tmp/d | uniq -c | awk "\$1>1" | wc -l; awk "{h=\$1; \$1=\"\"; sub(/^ +/,\"\"); if(h==p){print} p=h}" /tmp/d | tr "\n" "\0" | xargs -0 stat -c "%s" | awk "{s+=\$1} END{print s/1048576\" MB in duplicate copies\"}"'
stop_vm; log done
