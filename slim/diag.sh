#!/bin/bash
# diag.sh <new|old> : boots the CKA disk with (new) or without (old) the latest fixes and shows why the cluster is not Ready
T=cka; . $(dirname $(readlink -f $0))/lib.sh; V=$1
prepare_host; fetch_base; D=$W/$T-exam.qcow2; [ $V = new ] && { fetch_overlay; D=$W/$OV; }
K="docker exec cka-sim-k8s-env-1"; KC="$K timeout 20 kubectl --kubeconfig=/shared/kubeconfig --request-timeout=8s"
for n in 1 2; do echo "== $V boot $n"; mk_vm $D; start_vm; until_ok "web page" 300 web; until_ok ssh 100 vm true; until_ok "shared/ready" 300 shready
  for i in 1 2 3 4 5 6; do echo "-- $(el)s"; vm "$KC get nodes --no-headers 2>&1 | cut -c1-140; $KC get --raw /readyz 2>&1 | head -3 | cut -c1-150"; sleep 25; done
  echo "-- containers"; vm "docker ps -a --format '{{.Names}} {{.Status}}'; $K docker ps -a --format '{{.Names}} {{.Status}}'; $K docker inspect -f '{{.Name}} {{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' \$($K docker ps -aq); free -m; uptime"
  for c in $(vm "$K docker ps --format '{{.Names}}'"); do echo "-- $c"; vm "$K docker exec $c sh -c 'crictl ps -a 2>/dev/null | cut -c1-150 | head -14; systemctl is-active kubelet containerd; journalctl -u kubelet --no-pager -n 6 2>/dev/null | cut -c1-260'"; done
  echo "-- api log"; vm "$K docker exec sim-control-plane sh -c 'for x in kube-apiserver etcd; do id=\$(crictl ps -a --name \$x -q | head -1); echo \$x; crictl logs --tail 12 \$id 2>&1 | cut -c1-260; done; grep -E \"advertise|etcd-servers\" /etc/kubernetes/manifests/kube-apiserver.yaml; ls /var/lib/etcd* | head'"
  echo "-- env log"; vm "docker logs --timestamps --since 15m cka-sim-k8s-env-1 2>&1 | grep -vE 'level=info' | tail -25 | cut -c1-220; journalctl -b -o short-monotonic -u cka-sim-boot.service | tail -8 | cut -c1-160"
  stop_vm; done; log done
