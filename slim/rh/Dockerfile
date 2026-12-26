FROM almalinux:9
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 SHELL=/bin/bash TERM=xterm-256color
RUN dnf install -y epel-release && dnf config-manager --set-enabled crb || true
RUN dnf install -y --allowerasing --setopt=install_weak_deps=False vim-enhanced nano sudo bash-completion less man-db wget curl git tar gzip bzip2 xz zip unzip findutils grep gawk sed procps-ng psmisc sysstat lsof strace iproute iputils net-tools bind-utils nmap-ncat openssh-clients util-linux lvm2 xfsprogs e2fsprogs parted passwd cronie acl attr jq nfs-utils quota usermode hostname which kbd binutils python3-pyyaml \
 firewalld dbus-daemon dbus-tools policycoreutils policycoreutils-python-utils libselinux-utils selinux-policy-targeted zsh NetworkManager NetworkManager-tui && dnf clean all && rm -rf /var/cache/dnf
COPY docker /usr/local/bin/docker
COPY rhcsa-firewalld-service.sh /usr/local/bin/edutime-firewalld
COPY p10k /usr/local/share/powerlevel10k
RUN chmod 755 /usr/local/bin/edutime-firewalld && useradd -m -s /bin/bash -u 1000 student && echo student:student | chpasswd && echo root:root | chpasswd && echo 'student ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/student && chmod 0440 /etc/sudoers.d/student && mkdir -p /tmp/exam_lab /home/student/exam_lab && chmod 1777 /tmp/exam_lab && chown -R student:student /home/student/exam_lab
WORKDIR /root
CMD ["/bin/bash"]
