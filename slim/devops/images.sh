#!/bin/bash
# images.sh <terraform|ansible|istio|ckslab> : builds and pulls everything of one course into the local docker; runs in this folder
set -eo pipefail; cd "$(dirname "$0")"; T=$1; S=docker.io/rancher; L=docker.io/library; B=docker.io/istio/examples-bookinfo
K="$S/local-path-provisioner:v0.0.32 $S/mirrored-coredns-coredns:1.13.1 $S/mirrored-library-busybox:1.36.1 $S/mirrored-pause:3.6 $L/nginx:1.28.0-alpine"; I=; P=
case $T in
 terraform) K="$K $S/mirrored-metrics-server:v0.8.0 $L/nginx:1.29.0-alpine docker.io/gitea/gitea:1.24.6"; P="floci/floci:2.7.0 postgres:16-alpine"; N="ami k3s";;
 ansible) K=; N="rhel ubuntu";;
 istio) I="docker.io/istio/pilot:1.32.2-distroless docker.io/istio/proxyv2:1.32.2-distroless docker.io/curlimages/curl:8.11.1 docker.io/mccutchen/go-httpbin:v2.15.0"; for x in productpage-v1 details-v1 ratings-v1 reviews-v1 reviews-v2 reviews-v3; do I="$I $B-$x:1.20.3"; done; N=k3s;;
 ckslab) K=; C="quay.io/cilium/cilium:v1.20.6 quay.io/cilium/operator-generic:v1.20.6 $L/nginx:1.28.0-alpine $L/nginx:1.29.0-alpine $L/alpine:3.20.0 $L/alpine:3.25.1 docker.io/curlimages/curl:8.11.1 $L/busybox:1.36.1"; I="docker.io/istio/pilot:1.32.2-distroless docker.io/istio/proxyv2:1.32.2-distroless"; P="$L/registry:3 public.ecr.aws/aws-ec2/amazon-ec2-metadata-mock:v1.13.0"; N=cks-node;;
 *) echo "which course?"; exit 1;;
esac
get() { for i in 1 2 3; do docker pull -q $1 && return; sleep 5; done; return 1; }; export -f get
[ -z "$K$I$P" ] || printf '%s\n' $K $I $P $C | xargs -P4 -I{} bash -c 'get {}'
[ -z "$K" ] || docker save -o k3s-images.tar $K; [ "$T" != istio ] || docker save -o istio-images.tar $I; [ "$T" != ckslab ] || docker save -o cks-images.tar $C $I
BX=/usr/local/lib/docker/cli-plugins/docker-buildx; if ! docker buildx version >/dev/null 2>&1; then
  A=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/'); V=v0.23.0; U=https://github.com/docker/buildx/releases/download/$V; mkdir -p $(dirname $BX); curl -sfL --retry 4 -o $BX $U/buildx-$V.linux-$A
  echo "$(curl -sfL --retry 4 $U/checksums.txt | grep "buildx-$V.linux-$A\$" | cut -d' ' -f1)  $BX" | sha256sum -c -; chmod 755 $BX; trap "rm -f $BX" EXIT; fi
export DOCKER_BUILDKIT=1; b() { docker build -q ${NET:+--network $NET} --target $1 -t $2 .; }
b term-$T edutime-devops:term
for x in $N; do case $x in ami) b ami public.ecr.aws/docker/library/ubuntu:24.04;; k3s) b k3s edutime-devops:k3s-1.33;; *) b $x edutime-devops:$x;; esac; done
[ -z "$K$I" ] || docker rmi -f $K $I $C >/dev/null; rm -f k3s-images.tar
