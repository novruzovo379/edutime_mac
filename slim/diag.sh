#!/bin/bash
# Why is the CKA API sometimes refused after a boot, and do fixed node addresses cure it?
T=cka; . $(dirname $(readlink -f $0))/lib.sh; V=$1
prepare_host; fetch_base; fetch_overlay; D=$W/$OV
K="docker exec cka-sim-k8s-env-1"; api() { vm "$K timeout 10 kubectl --kubeconfig=/shared/kubeconfig --request-timeout=5s get --raw /readyz" 2>/dev/null | grep -q ok; }
ips() { vm "$K docker inspect -f '{{.Name}} {{range .NetworkSettings.Networks}}{{.IPAddress}} {{.MacAddress}}{{end}}' aux-master1-control-plane sim-control-plane sim-worker" | tr '\n' ' '; echo; }
for n in 1 2 3; do echo "== boot $n"; mk_vm $D; start_vm; until_ok ssh 100 vm true; sleep 45; until_ok api 30 api; R=$?; ips
  if [ $n = 1 ]; then echo "-- start script"; vm "$K sed -n '/fast-boot/,/Standard cold/p' /start.sh"; fi
  if [ $R != 0 ]; then echo "-- network"; vm "$K sh -c 'grep server: /shared/kubeconfig; for c in aux-master1-control-plane sim-control-plane sim-worker; do echo \$c; docker port \$c; docker inspect -f \"{{json .NetworkSettings.Networks}}\" \$c | cut -c1-600; done; iptables -t nat -S | grep -iE \"6443|DOCKER\" | head -20; (ss -ltnp || netstat -ltnp) 2>/dev/null | head -20; curl -sk -m 3 https://172.19.0.3:6443/readyz; echo; hostname -i; docker exec sim-control-plane sh -c \"ss -ltnp | grep 6443; crictl ps | grep apiserver\"'"
    echo "-- fixed addresses"; vm "$K sh -c 'N=\$(docker inspect -f \"{{range \\\$k,\\\$v := .NetworkSettings.Networks}}{{\\\$k}}{{end}}\" sim-control-plane); docker stop -t 2 aux-master1-control-plane sim-control-plane sim-worker >/dev/null; for x in aux-master1-control-plane:172.19.0.2 sim-control-plane:172.19.0.3 sim-worker:172.19.0.4; do docker network disconnect \$N \${x%%:*}; docker network connect --ip \${x##*:} \$N \${x%%:*}; done; docker start sim-control-plane sim-worker aux-master1-control-plane'"
    T0=$(date +%s.%N); until_ok "api after fixed addresses" 120 api; ips; vm "$K docker port sim-control-plane; $K kubectl --kubeconfig=/shared/kubeconfig get nodes --no-headers"; fi
  stop_vm; done; log done
