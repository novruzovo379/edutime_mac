#!/bin/bash
set -euo pipefail

image=exam-task-sandbox:security-tools-v3
warm=edutime-warm-rhcsa
warm_image=$(docker inspect -f '{{.Config.Image}}' "$warm" 2>/dev/null || true)
if [ -n "$warm_image" ] && [ "$warm_image" != "$image" ]; then
    docker rm -f "$warm"
fi
if docker image inspect "$image" >/dev/null 2>&1; then
    exit 0
fi

base=exam-task-sandbox:latest
if ! docker image inspect "$base" >/dev/null 2>&1; then
    base=rhcsa-task-sandbox:latest
fi
container=$(docker create --network none \
    -v /opt/edutime-tasks/security-rpms:/security-rpms:ro \
    "$base" /bin/bash -ec '
        dnf -y --disablerepo="*" --setopt=install_weak_deps=False install /security-rpms/*.rpm
        chmod 755 /usr/local/bin/edutime-firewalld
        for command in firewall-cmd firewalld getenforce sestatus setenforce semanage restorecon getsebool setsebool; do
            command -v "$command"
        done
        dnf clean all
    ')
trap 'docker rm -f "$container" >/dev/null' EXIT
docker cp /opt/edutime-tasks/rhcsa-firewalld-service.sh "$container:/usr/local/bin/edutime-firewalld"
docker start -a "$container"
test "$(docker inspect -f '{{.State.ExitCode}}' "$container")" = 0
docker commit "$container" "$image"
