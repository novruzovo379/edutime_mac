# images of the practice machines (Terraform + AWS, Ansible, Istio); everything a lesson needs is inside, no internet at lesson time
FROM almalinux:9 AS base
ENV LANG=C.UTF-8
RUN dnf -y -q install epel-release && dnf -y -q install --setopt=install_weak_deps=False vim-enhanced nano less procps-ng iproute iputils findutils diffutils which jq git-core tar gzip unzip bash-completion sudo openssh-clients openssl python3 man-db groff-base && dnf clean all && rm -rf /var/cache/dnf
# newer runc starts exec sessions with umask 0: files would be writable for everyone and Ansible would ignore its settings
RUN echo 'umask 022' > /etc/lab-env && echo 'umask 022' >> /root/.bashrc && mkdir -p /root/.kube && printf 'alias k=kubectl\nalias tf=terraform\n[ -x /usr/local/bin/terraform ] && complete -C /usr/local/bin/terraform terraform tf\n[ -x /usr/local/bin/kubectl ] && source <(kubectl completion bash 2>/dev/null) && complete -o default -F __start_kubectl k\n' >> /root/.bashrc
ENV BASH_ENV=/etc/lab-env
COPY n idem /usr/local/bin/
WORKDIR /root
CMD ["sleep","infinity"]

FROM base AS kube
ARG K8S=1.33.6
RUN set -e; A=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); curl -sf --retry 3 -o /usr/local/bin/kubectl https://dl.k8s.io/release/v$K8S/bin/linux/$A/kubectl; echo "$(curl -sf --retry 3 https://dl.k8s.io/release/v$K8S/bin/linux/$A/kubectl.sha256)  /usr/local/bin/kubectl" | sha256sum -c -; chmod 755 /usr/local/bin/kubectl

FROM kube AS term-terraform
ARG TF=1.17.3
ENV AWS_ENDPOINT_URL=http://localhost:4566 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=
RUN dnf -y -q install --setopt=install_weak_deps=False awscli2 postgresql && dnf clean all && rm -rf /var/cache/dnf
RUN set -e; A=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); cd /tmp; curl -sfO --retry 3 https://releases.hashicorp.com/terraform/$TF/terraform_${TF}_linux_$A.zip; curl -sf --retry 3 https://releases.hashicorp.com/terraform/$TF/terraform_${TF}_SHA256SUMS | grep "_linux_$A.zip" | sha256sum -c -; unzip -q terraform_${TF}_linux_$A.zip terraform -d /usr/local/bin; rm terraform_*
# one copy of every provider for all projects: a project took 710 MB before
RUN mkdir -p /tmp/m /usr/share/terraform/providers && cd /tmp/m && printf 'terraform {\n required_providers {\n  local = { source = "hashicorp/local" }\n  random = { source = "hashicorp/random" }\n  null = { source = "hashicorp/null" }\n  tls = { source = "hashicorp/tls" }\n  aws = { source = "hashicorp/aws", version = "6.75.0" }\n  kubernetes = { source = "hashicorp/kubernetes" }\n }\n}\n' > main.tf \
 && terraform providers mirror /usr/share/terraform/providers >/dev/null && rm -rf /tmp/m && mkdir -p /root/.terraform.d/plugin-cache && printf 'plugin_cache_dir = "/root/.terraform.d/plugin-cache"\nplugin_cache_may_break_dependency_lock_file = true\nprovider_installation {\n  filesystem_mirror {\n    path = "/usr/share/terraform/providers"\n  }\n}\ndisable_checkpoint = true\n' > /root/.terraformrc
RUN mkdir -p /root/.aws && printf '[default]\naws_access_key_id = test\naws_secret_access_key = test\n' > /root/.aws/credentials

FROM base AS term-ansible
ENV ANSIBLE_NOCOWS=1
RUN dnf -y -q install --setopt=install_weak_deps=False ansible-core ansible-collection-ansible-posix ansible-collection-community-general sshpass postgresql && dnf clean all && rm -rf /var/cache/dnf \
 && ansible-galaxy collection install community.postgresql:3.4.1 -p /usr/share/ansible/collections >/dev/null

FROM kube AS term-istio
ARG ISTIO=1.32.2
RUN set -e; A=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); cd /tmp; f=istioctl-$ISTIO-linux-$A.tar.gz; u=https://github.com/istio/istio/releases/download/$ISTIO; curl -sfLO --retry 3 $u/$f; curl -sfL --retry 3 $u/$f.sha256 | sha256sum -c -; tar -xzf $f -C /usr/local/bin istioctl; rm $f; chmod 755 /usr/local/bin/istioctl

FROM almalinux:9 AS repotool
RUN dnf -y -q install createrepo_c

FROM registry.access.redhat.com/ubi9/ubi-init:latest AS rhelbase
RUN dnf -y -q install --setopt=install_weak_deps=False openssh-server sudo python3 cronie iproute procps-ng hostname dnf-plugins-core findutils \
 && mkdir /opt/repo && dnf -y -q download --resolve --destdir /opt/repo httpd mod_ssl zip unzip nginx php-fpm php-pgsql postgresql logrotate && mkdir /etc/yum.repos.d/off && mv /etc/yum.repos.d/*.repo /etc/yum.repos.d/off/ \
 && printf '[lab]\nname=EduTime lab\nbaseurl=file:///opt/repo\ngpgcheck=0\nenabled=1\n' > /etc/yum.repos.d/lab.repo && useradd -m devops && echo 'devops ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/devops \
 && mkdir -p /etc/systemd/system/sshd.service.d && printf '[Service]\nExecStartPre=\nExecStartPre=/usr/bin/ssh-keygen -A\nRestart=on-failure\nRestartSec=1\n' > /etc/systemd/system/sshd.service.d/keys.conf && echo 'PerSourcePenalties no' > /etc/ssh/sshd_config.d/10-lab.conf && systemctl enable sshd crond && systemctl mask sshd-keygen@rsa sshd-keygen@ecdsa sshd-keygen@ed25519 systemd-udevd systemd-sysctl systemd-modules-load systemd-logind systemd-remount-fs getty.target console-getty dev-hugepages.mount sys-kernel-config.mount sys-kernel-debug.mount sys-fs-fuse-connections.mount && rm -f /etc/ssh/ssh_host_* && dnf clean all && rm -rf /var/cache/dnf

FROM repotool AS rhelrepo
COPY --from=rhelbase /opt/repo /opt/repo
RUN createrepo_c -q /opt/repo

FROM rhelbase AS rhel
COPY --from=rhelrepo /opt/repo /opt/repo
CMD ["/sbin/init"]

FROM ubuntu:22.04 AS ubuntu
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus openssh-server sudo python3 python3-apt cron iproute2 procps dpkg-dev >/dev/null \
 && mkdir /opt/repo && cd /opt/repo && apt-get install -y -qq --no-install-recommends --download-only -o Dir::Cache::archives=/opt/repo apache2 nginx zip unzip haproxy postgresql postgresql-client python3-psycopg2 acl php-fpm php-pgsql logrotate >/dev/null && rm -rf partial lock && dpkg-scanpackages . > Packages 2>/dev/null \
 && mkdir /etc/apt/off && mv /etc/apt/sources.list /etc/apt/off/ && echo 'deb [trusted=yes] file:/opt/repo ./' > /etc/apt/sources.list && rm -rf /var/lib/apt/lists/* && apt-get update -qq \
 && useradd -m -s /bin/bash devops && echo 'devops ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/devops \
 && mkdir -p /etc/systemd/system/ssh.service.d && printf '[Service]\nExecStartPre=\nExecStartPre=/usr/bin/ssh-keygen -A\nRestart=on-failure\nRestartSec=1\n' > /etc/systemd/system/ssh.service.d/keys.conf && systemctl enable ssh cron && systemctl mask systemd-udevd systemd-sysctl systemd-modules-load systemd-logind systemd-remount-fs getty.target console-getty systemd-resolved dev-hugepages.mount sys-kernel-config.mount sys-kernel-debug.mount sys-fs-fuse-connections.mount apt-daily.timer apt-daily-upgrade.timer && rm -f /etc/ssh/ssh_host_*
CMD ["/sbin/init"]

# server image of the EC2 lessons (stands in for the Ubuntu AMI)
FROM ubuntu:24.04 AS ami
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends openssh-server openssh-client python3 curl iproute2 procps postgresql-client >/dev/null && rm -rf /var/lib/apt/lists/*

# k3s that already holds the images its pods need; the thresholds keep pods alive on a small disk
FROM rancher/k3s:v1.33.6-k3s1 AS k3s
COPY k3s-images.tar /var/lib/rancher/k3s/agent/images/lab.tar
COPY k3s.yaml /etc/rancher/k3s/config.yaml

# CKS: the terminal with the tools of the exam
FROM base AS term-ckslab
ARG K8S=1.37.0 CILIUM=0.20.3 ISTIO=1.32.2 TRIVY=0.77.0 KUBESEC=2.15.0 LINTER=0.8.3 HADOLINT=2.20.0 COSIGN=3.1.7 GITLEAKS=8.30.1
COPY n-cks /usr/local/bin/n
RUN dnf -y -q install --setopt=install_weak_deps=False nmap nmap-ncat bind-utils tcpdump && dnf clean all && rm -rf /var/cache/dnf
RUN set -e; A=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); cd /tmp; G=https://github.com; c() { curl -sfL --retry 4 -o "$1" "$2"; }; s() { curl -sfL --retry 4 "$1" | grep -E "[ */]$2\$" | awk -v f="$3" '{print $1"  "f}' | sha256sum -c -; }; \
  c k https://dl.k8s.io/release/v$K8S/bin/linux/$A/kubectl; echo "$(curl -sfL --retry 4 https://dl.k8s.io/release/v$K8S/bin/linux/$A/kubectl.sha256)  k" | sha256sum -c -; install k /usr/local/bin/kubectl; \
  c c.tgz $G/cilium/cilium-cli/releases/download/v$CILIUM/cilium-linux-$A.tar.gz; s $G/cilium/cilium-cli/releases/download/v$CILIUM/cilium-linux-$A.tar.gz.sha256sum cilium-linux-$A.tar.gz c.tgz; tar -xzf c.tgz -C /usr/local/bin cilium; \
  c i.tgz $G/istio/istio/releases/download/$ISTIO/istioctl-$ISTIO-linux-$A.tar.gz; tar -xzf i.tgz -C /usr/local/bin istioctl; \
  T=$([ $A = amd64 ] && echo 64bit || echo ARM64); c t.tgz $G/aquasecurity/trivy/releases/download/v$TRIVY/trivy_${TRIVY}_Linux-$T.tar.gz; s $G/aquasecurity/trivy/releases/download/v$TRIVY/trivy_${TRIVY}_checksums.txt trivy_${TRIVY}_Linux-$T.tar.gz t.tgz; tar -xzf t.tgz -C /usr/local/bin trivy; \
  c s.tgz $G/controlplaneio/kubesec/releases/download/v$KUBESEC/kubesec_linux_$A.tar.gz; tar -xzf s.tgz -C /usr/local/bin kubesec; \
  c l.tgz $G/stackrox/kube-linter/releases/download/v$LINTER/kube-linter-linux$([ $A = arm64 ] && echo _arm64).tar.gz; tar -xzf l.tgz -C /usr/local/bin; \
  c h $G/hadolint/hadolint/releases/download/v$HADOLINT/hadolint-linux-$(uname -m | sed s/aarch64/arm64/); install h /usr/local/bin/hadolint; \
  c o $G/sigstore/cosign/releases/download/v$COSIGN/cosign-linux-$A; install o /usr/local/bin/cosign; \
  c g.tgz $G/gitleaks/gitleaks/releases/download/v$GITLEAKS/gitleaks_${GITLEAKS}_linux_$([ $A = amd64 ] && echo x64 || echo arm64).tar.gz; tar -xzf g.tgz -C /usr/local/bin gitleaks; \
  rm -rf /tmp/*; chmod 755 /usr/local/bin/*; chown root:root /usr/local/bin/*; for x in kubectl cilium istioctl trivy kubesec kube-linter hadolint cosign gitleaks; do command -v $x; done
RUN for i in 1 2 3; do trivy image --quiet --download-db-only --db-repository mirror.gcr.io/aquasec/trivy-db:2 && break; sleep 5; done; ls -la /root/.cache/trivy/db && printf 'db:\n  skip-update: true\n  java-skip-update: true\nmisconfiguration:\n  checks-bundle-repository: ""\n' > /root/trivy.yaml && printf 'export TRIVY_SKIP_DB_UPDATE=true TRIVY_SKIP_JAVA_DB_UPDATE=true TRIVY_SKIP_CHECK_UPDATE=true TRIVY_OFFLINE_SCAN=true TRIVY_SKIP_VERSION_CHECK=true\n' >> /etc/lab-env && echo 'source /etc/lab-env' >> /root/.bashrc && rm /root/trivy.yaml
RUN mkdir -p /root/.ssh && chmod 700 /root/.ssh && printf 'Host cp1 node1\n  User root\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  LogLevel ERROR\n' > /root/.ssh/config && chmod 600 /root/.ssh/config

# CKS: the image policy server of the lessons (github.com/flavio/kube-image-bouncer, built from its source)
FROM golang:1.25-alpine AS bouncer
ENV GO111MODULE=off CGO_ENABLED=0
RUN wget -qO- https://github.com/flavio/kube-image-bouncer/archive/refs/heads/master.tar.gz | tar xz && mkdir -p /go/src/github.com/flavio && mv kube-image-bouncer-master /go/src/github.com/flavio/kube-image-bouncer && cd /go/src/github.com/flavio/kube-image-bouncer && go build -ldflags='-s -w' -o /kube-image-bouncer

# CKS: a node of a real kubeadm cluster (official image of the kind project: systemd, containerd, kubelet, kubeadm) with the programs of the lessons
FROM kindest/node:v1.37.0 AS cks-node
ARG ETCD=3.7.5 FALCO=0.45.2 BENCH=0.17.0
RUN set -e; printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d; chmod 755 /usr/sbin/policy-rc.d; apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get -o Dpkg::Options::=--force-confold install -y -qq --no-install-recommends openssh-server sudo vim-tiny nano less jq openssl ufw docker.io docker-cli vsftpd avahi-daemon cups rpcbind unattended-upgrades tcpdump python3 kmod iproute2 iptables procps lsof psmisc curl zstd >/dev/null; \
  systemctl disable vsftpd avahi-daemon avahi-daemon.socket cups cups.socket cups.path rpcbind rpcbind.socket docker docker.socket ufw 2>/dev/null || true; systemctl disable containerd-shim 2>/dev/null || true; rm -f /usr/sbin/policy-rc.d; rm -rf /var/lib/apt/lists/* /var/cache/apt; \
  systemctl enable ssh; mkdir -p /etc/systemd/system/ssh.service.d /run/sshd; printf '[Service]\nExecStartPre=\nExecStartPre=/usr/bin/ssh-keygen -A\nRestart=on-failure\nRestartSec=1\n' > /etc/systemd/system/ssh.service.d/keys.conf; rm -f /etc/ssh/ssh_host_*; printf 'PermitRootLogin prohibit-password\nPasswordAuthentication no\nPerSourcePenalties no\n' > /etc/ssh/sshd_config.d/10-lab.conf; echo "alias k=kubectl" >> /root/.bashrc; printf 'runtime-endpoint: unix:///run/containerd/containerd.sock\n' > /etc/crictl.yaml
COPY --from=bouncer /kube-image-bouncer /usr/local/bin/kube-image-bouncer
RUN set -e; A=$(dpkg --print-architecture); M=$(uname -m); cd /tmp; c() { curl -sfL --retry 4 -o "$1" "$2"; }; \
  c e.tgz https://github.com/etcd-io/etcd/releases/download/v$ETCD/etcd-v$ETCD-linux-$A.tar.gz; echo "$(curl -sfL https://github.com/etcd-io/etcd/releases/download/v$ETCD/SHA256SUMS | grep "linux-$A.tar.gz" | cut -d' ' -f1)  e.tgz" | sha256sum -c -; tar -xzf e.tgz --strip-components=1 -C /usr/local/bin etcd-v$ETCD-linux-$A/etcdctl; \
  c k.tgz https://github.com/aquasecurity/kube-bench/releases/download/v$BENCH/kube-bench_${BENCH}_linux_$A.tar.gz; mkdir -p /etc/kube-bench; tar -xzf k.tgz -C /etc/kube-bench; mv /etc/kube-bench/kube-bench /usr/local/bin/; \
  U=https://storage.googleapis.com/gvisor/releases/release/latest/$M; c gvisor.tar.zstd $U/gvisor.tar.zstd; c g.sum $U/gvisor.tar.zstd.sha512; sha512sum -c g.sum; zstd -dcq gvisor.tar.zstd | tar -x -C /usr/local/bin; ls -la /usr/local/bin; runsc --version | head -1; \
  c f.deb https://download.falco.org/packages/deb/stable/falco-$FALCO-$M.deb; dpkg -x f.deb /tmp/f; cp -a /tmp/f/usr /tmp/f/etc /; rm -rf /usr/src/falco*; systemctl daemon-reload 2>/dev/null || true; falco --version | head -1; chown -R root:root /usr/local/bin; rm -rf /tmp/*
