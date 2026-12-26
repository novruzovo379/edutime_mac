#!/bin/bash
# provision.sh <alma|ubuntu> : runs inside the new machine; /root/kit holds the service files
set -ex; D=$1; K=/root/kit; export DEBIAN_FRONTEND=noninteractive
if [ $D = alma ]; then
  cat /etc/almalinux-release; dnf -y -q install epel-release dnf-plugins-core; dnf config-manager --set-enabled crb
  dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
  dnf -y -q install --setopt=install_weak_deps=False NetworkManager-tui nfs-utils autofs firewalld policycoreutils-python-utils setools-console setroubleshoot-server lvm2 xfsprogs e2fsprogs dosfstools parted gdisk mdadm cryptsetup \
    vim-enhanced nano zsh bash-completion man-db man-pages less tmux wget curl git tar gzip bzip2 xz zip unzip rsync which tree jq psmisc procps-ng sysstat lsof strace iproute iputils net-tools bind-utils nmap-ncat tcpdump traceroute \
    openssh-server openssh-clients cronie at tuned chrony rsyslog acl attr quota httpd podman buildah skopeo container-selinux passwd sudo kbd glibc-langpack-en python3 docker-ce docker-ce-cli containerd.io stress-ng
  dnf -y -q remove cloud-init cockpit-ws 2>/dev/null || true
  systemctl enable docker firewalld NetworkManager sshd chronyd crond atd rsyslog tuned; systemctl disable kdump dnf-makecache.timer 2>/dev/null || true
  systemctl start firewalld docker; for s in nfs mountd rpc-bind; do firewall-cmd -q --permanent --add-service=$s; done; firewall-cmd -q --permanent --add-port=5055-5056/tcp; firewall-cmd --reload
  sed -i 's/^GRUB_TIMEOUT=.*/GRUB_TIMEOUT=3/;s/^GRUB_TERMINAL.*/GRUB_TERMINAL="console"/;s/^GRUB_SERIAL_COMMAND.*//' /etc/default/grub; grep -q GRUB_TIMEOUT= /etc/default/grub || echo GRUB_TIMEOUT=3 >> /etc/default/grub
  grubby --update-kernel=ALL --remove-args="console=ttyS0,115200n8 console=ttyS0,115200 console=ttyS0 crashkernel no_timer_check" ; grubby --update-kernel=ALL --args="console=tty0"; sed -i 's/console=ttyS0[^ "]*//g;s/crashkernel=[^ "]*//g' /etc/default/grub; grub2-mkconfig -o /boot/grub2/grub.cfg
  rm -f /etc/NetworkManager/system-connections/* /etc/sysconfig/network-scripts/ifcfg-*
  printf '[connection]\nid=eth0\ntype=ethernet\ninterface-name=eth0\n\n[ipv4]\nmethod=auto\n\n[ipv6]\nmethod=auto\n' > /etc/NetworkManager/system-connections/eth0.nmconnection; chmod 600 /etc/NetworkManager/system-connections/*
  printf '[main]\nno-auto-default=*\n' > /etc/NetworkManager/conf.d/10-edutime.conf
  mkdir -p $K/ctx; cp $K/svc/rhcsa-firewalld-service.sh $K/Dockerfile $K/ctx/; cp /usr/bin/docker $K/ctx/docker; mkdir $K/ctx/p10k; tar -xzf $K/svc/powerlevel10k.tar.gz -C $K/ctx/p10k; ls $K/ctx/p10k | head -5
  [ -f $K/ctx/p10k/powerlevel10k.zsh-theme ] || { s=$(dirname $(find $K/ctx/p10k -name powerlevel10k.zsh-theme | head -1)); mv $s $K/ctx/p; rm -rf $K/ctx/p10k; mv $K/ctx/p $K/ctx/p10k; }
  docker build -q --network host -t exam-task-sandbox:latest $K/ctx; docker tag exam-task-sandbox:latest rhcsa-task-sandbox:latest; docker builder prune -af >/dev/null
  mkdir -p /usr/local/share; cp -r $K/ctx/p10k /usr/local/share/powerlevel10k
  printf 'EDU_TRACK=rhcsa\nEDU_LOCAL_K3S=0\nTASK_SANDBOX_IMAGE=exam-task-sandbox:latest\n' > /etc/default/edutime-tasks
else
  cat /etc/os-release | head -2; apt-get update -qq; apt-get install -y -qq zsh vim nano git curl wget tmux tree jq zip unzip rsync net-tools dnsutils traceroute tcpdump nfs-common nfs-kernel-server autofs lvm2 parted gdisk acl attr ufw at cron man-db bash-completion strace lsof sysstat htop python3 network-manager >/dev/null
  apt-get purge -y -qq cloud-init snapd >/dev/null; apt-get autoremove -y -qq >/dev/null; rm -rf /etc/cloud /var/lib/cloud /etc/netplan/*
  printf 'network:\n  version: 2\n  renderer: NetworkManager\n  ethernets:\n    eth0:\n      dhcp4: true\n      optional: true\n' > /etc/netplan/01-net.yaml; chmod 600 /etc/netplan/*
  systemctl disable systemd-networkd-wait-online.service NetworkManager-wait-online.service nfs-server 2>/dev/null || true; systemctl mask systemd-networkd-wait-online.service
  rm -f /etc/default/grub.d/50-cloudimg-settings.cfg; sed -i 's/^GRUB_TIMEOUT_STYLE=.*/GRUB_TIMEOUT_STYLE=menu/;s/^GRUB_TIMEOUT=.*/GRUB_TIMEOUT=2/;s/^GRUB_CMDLINE_LINUX=.*/GRUB_CMDLINE_LINUX="net.ifnames=0 console=tty0"/;s/^GRUB_CMDLINE_LINUX_DEFAULT=.*/GRUB_CMDLINE_LINUX_DEFAULT="quiet"/' /etc/default/grub; printf 'GRUB_RECORDFAIL_TIMEOUT=2\nGRUB_TERMINAL=console\nGRUB_GFXPAYLOAD_LINUX=text\n' >> /etc/default/grub; update-grub
  id student >/dev/null 2>&1 || true; mkdir -p $K/p; tar -xzf $K/svc/powerlevel10k.tar.gz -C $K/p; cp -r $(dirname $(find $K/p -name powerlevel10k.zsh-theme | head -1)) /usr/local/share/powerlevel10k
  printf 'EDU_TRACK=ubuntu\nEDU_LOCAL_K3S=0\nEDU_HOST_ONLY=1\n' > /etc/default/edutime-tasks
fi
# without a fixed domain NFS asks the internet for one and the first access waits when there is no answer
sed -i '/^[# ]*Domain *=/d;s/^\[General\].*/[General]\nDomain = lab.local/' /etc/idmapd.conf; grep -q '^Domain = lab.local' /etc/idmapd.conf
echo 'kernel.printk = 3 4 1 3' > /etc/sysctl.d/90-console.conf
mkdir -p /opt/edutime-tasks; cp -r $K/svc/{task_docker_service.py,task_setup_scripts.py,tasks_questions.json,rhcsa-nm-service.sh,rhcsa-zshrc,vendor-pty-v15,ui,task-term} /opt/edutime-tasks/
[ $D = ubuntu ] && rm -f /opt/edutime-tasks/{tasks_questions.json,rhcsa-nm-service.sh}; chown -R root:root /opt/edutime-tasks /usr/local/share/powerlevel10k
install -m644 $K/svc/rhcsa-zshrc /root/.zshrc; touch /root/.hushlogin; usermod -s /bin/zsh root
id student >/dev/null 2>&1 || useradd -m -s /bin/bash student; echo root:root | chpasswd; echo student:student | chpasswd; echo 'student ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/student; chmod 440 /etc/sudoers.d/student
install -m755 $K/role.sh /usr/local/sbin/edutime-role; printf '192.168.50.10 vm1 node1\n192.168.50.20 vm2 node2\n' >> /etc/hosts
printf '[Unit]\nDescription=Address and name of the practice machine\nDefaultDependencies=no\nAfter=local-fs.target systemd-udevd.service\nBefore=NetworkManager.service network-pre.target\nWants=network-pre.target\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/usr/local/sbin/edutime-role\n\n[Install]\nWantedBy=multi-user.target\n' > /etc/systemd/system/edutime-lan-role.service
printf '[Unit]\nDescription=EduTime practice service\nAfter=network.target docker.service\n%s\n[Service]\nType=simple\nEnvironmentFile=-/etc/default/edutime-tasks\nEnvironment=PYTHONPATH=/opt/edutime-tasks/vendor-pty-v15\nExecStart=/usr/bin/python3 /opt/edutime-tasks/task_docker_service.py\nRestart=always\nRestartSec=3\nKillMode=process\n%s\n[Install]\nWantedBy=multi-user.target\n' "$([ $D = alma ] && echo Wants=docker.service)" "$([ $D = alma ] && printf "SELinuxContext=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023\n")" > /etc/systemd/system/edutime-tasks.service
mkdir -p /etc/systemd/system/getty@tty1.service.d; printf '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin root --noclear %%I $TERM\n' > /etc/systemd/system/getty@tty1.service.d/autologin.conf
[ $D = ubuntu ] && sed -i 's/^\[ -d \/etc\/NetworkManager.*//' /usr/local/sbin/edutime-role
systemctl daemon-reload; systemctl enable edutime-lan-role edutime-tasks getty@tty1; timedatectl set-timezone Asia/Baku || true
command -v restorecon >/dev/null && restorecon -RF /opt/edutime-tasks /usr/local /etc/systemd/system /etc/NetworkManager /root /etc/hosts /etc/sudoers.d /etc/default 2>/dev/null
echo PROVISIONED
