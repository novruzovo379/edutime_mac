#!/bin/bash
# provision.sh : runs inside the new AlmaLinux 9 machine after the common steps of ../rh/provision.sh
set -ex; T=$1; K=/root/kit; cd $K/devops
mkdir -p /etc/docker /var/lib/edutime; echo '{"features":{"containerd-snapshotter":false},"log-opts":{"max-size":"10m"}}' > /etc/docker/daemon.json
systemctl stop docker; rm -rf /var/lib/docker/* /var/lib/containerd/*; systemctl start docker
printf 'fs.inotify.max_user_instances = 1024\nfs.inotify.max_user_watches = 524288\nnet.ipv4.ip_forward = 1\n' > /etc/sysctl.d/91-devops.conf; sysctl -q --system
printf 'br_netfilter\noverlay\niptable_nat\niptable_filter\niptable_mangle\nip6table_nat\nip6table_filter\nip6table_mangle\nxt_REDIRECT\nxt_owner\nxt_tcpudp\nxt_conntrack\nxt_multiport\n' > /etc/modules-load.d/devops.conf; systemctl restart systemd-modules-load || true
NET=host bash images.sh $T
install -m644 devops_lab.py /opt/edutime-tasks/devops_lab.py; install -m600 $K/devops_lessons.json /opt/edutime-tasks/devops_lessons.json; rm -f /opt/edutime-tasks/tasks_questions.json; echo '{}' > /opt/edutime-tasks/tasks_questions.json
case $T in istio|ckslab) EDU_TRACK=$T python3 /opt/edutime-tasks/devops_lab.py bake;; esac
rm -f istio-images.tar cks-images.tar; docker image prune -f >/dev/null; docker builder prune -af >/dev/null; docker images
printf 'EDU_TRACK=%s\nEDU_LOCAL_K3S=0\n' $T > /etc/default/edutime-tasks
echo DEVOPS-READY
