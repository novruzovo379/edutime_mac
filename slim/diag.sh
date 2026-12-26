#!/bin/bash
# Catch a boot in which the CKA API is refused, record the network state, then try cures from the lightest one up
T=cka; . $(dirname $(readlink -f $0))/lib.sh
prepare_host; lscpu | grep 'Model name'; fetch_base; fetch_overlay
K="docker exec cka-sim-k8s-env-1"; api() { vm "$K timeout 10 kubectl --kubeconfig=/shared/kubeconfig --request-timeout=5s get --raw /readyz" 2>/dev/null | grep -q ok; }
cat > $W/net.sh <<'S'
grep server: /shared/kubeconfig; getent hosts k8s-env; hostname -i
for c in sim-control-plane sim-worker aux-master1-control-plane; do echo "$c restart=$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}} started={{.State.StartedAt}} ports={{json .NetworkSettings.Ports}} want={{json .HostConfig.PortBindings}}' $c)"; docker inspect -f '{{json .NetworkSettings.Networks}}' $c | cut -c1-420; done
echo "-- listeners"; (ss -ltnp || netstat -ltnp) 2>/dev/null | grep -vE '127.0.0.11' | head -20; ps -o pid,args | grep -i '[d]ocker-proxy' | cut -c1-160
echo "-- nat"; iptables-save -c -t nat 2>/dev/null | grep -iE '6443|DNAT|DOCKER' | head -24; iptables-save -c -t filter 2>/dev/null | grep -iE '6443|DROP|REJECT' | head; ls /usr/sbin/iptables* | tr '\n' ' '; iptables --version
echo "-- direct"; for ip in $(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' sim-control-plane) 127.0.0.1 k8s-env; do echo "$ip: $(curl -sk -m 4 https://$ip:6443/readyz 2>&1 | head -c 200) rc=$?"; done
docker exec sim-control-plane sh -c 'ss -ltnp | grep 6443; ip -4 addr show eth0 | grep inet; curl -sk -m 4 https://127.0.0.1:6443/readyz; echo; ip neigh | head -5'
S
rec() { vm "docker logs --timestamps --since 10m cka-sim-k8s-env-1 2>&1 | grep -iE 'warn|error|fail|proxy|port' | tail -25 | cut -c1-330"; vm "docker exec -i cka-sim-k8s-env-1 sh" < $W/net.sh; }
for n in 1 2 3 4 5; do echo "== boot $n"; mk_vm $W/$OV; start_vm; until_ok ssh 100 vm true
  if until_ok "api" 75 api; then [ $n = 1 ] && { echo "-- good state"; rec; }; stop_vm; continue; fi
  echo "== FAILED BOOT"; rec
  T0=$(date +%s.%N); echo "-- cure 1: restart only the control plane container"; vm "$K docker restart -t 3 sim-control-plane"; until_ok "api after cure 1" 90 api || { T0=$(date +%s.%N); echo "-- cure 2: stop and start all nodes"; vm "$K sh -c 'docker stop -t 3 sim-control-plane sim-worker aux-master1-control-plane; docker start sim-control-plane sim-worker aux-master1-control-plane'"; until_ok "api after cure 2" 90 api; }
  rec | head -30; break; done; stop_vm; log done
