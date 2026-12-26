#!/bin/bash
# last step inside the machine: remove everything that belongs to the build
dnf clean all >/dev/null 2>&1 || apt-get clean; systemctl stop edutime-tasks docker 2>/dev/null
rm -rf /root/kit /root/.ssh /root/.bash_history /root/.zsh_history /home/*/.ssh/authorized_keys /etc/ssh/ssh_host_* /var/lib/cloud /var/cache/dnf /var/lib/apt/lists/* /tmp/* /var/tmp/* /etc/edutime-role
id almalinux >/dev/null 2>&1 && userdel -rf almalinux; id ubuntu >/dev/null 2>&1 && userdel -rf ubuntu; rm -f /etc/sudoers.d/90-cloud-init-users
[ -f /lib/systemd/system/ssh.service ] && printf '[Service]\nExecStartPre=\nExecStartPre=/usr/bin/ssh-keygen -A\nExecStartPre=/usr/sbin/sshd -t\n' > /tmp/k && mkdir -p /etc/systemd/system/ssh.service.d && mv /tmp/k /etc/systemd/system/ssh.service.d/keys.conf
journalctl --rotate -q; journalctl --vacuum-time=1s -q; find /var/log -type f -exec truncate -s0 {} +; truncate -s0 /etc/machine-id; echo localhost > /etc/hostname; sync; fstrim -a; (sleep 1; systemctl poweroff) &
