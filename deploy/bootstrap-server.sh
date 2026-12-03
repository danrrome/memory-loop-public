#!/bin/sh
set -eu

NODE_VERSION="v22.23.2"
NODE_ARCHIVE="node-${NODE_VERSION}-linux-x64.tar.xz"
NODE_URL="https://nodejs.org/dist/${NODE_VERSION}"
NODE_ROOT="/opt/node-${NODE_VERSION}"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates caddy curl tar xz-utils

if [ ! -x "${NODE_ROOT}/bin/node" ]; then
    task_tmp="$(mktemp -d)"
    trap 'rm -rf "$task_tmp"' EXIT INT TERM
    curl -fsSLo "${task_tmp}/${NODE_ARCHIVE}" "${NODE_URL}/${NODE_ARCHIVE}"
    curl -fsSLo "${task_tmp}/SHASUMS256.txt" "${NODE_URL}/SHASUMS256.txt"
    expected="$(awk -v file="${NODE_ARCHIVE}" '$2 == file { print $1 }' "${task_tmp}/SHASUMS256.txt")"
    actual="$(sha256sum "${task_tmp}/${NODE_ARCHIVE}" | awk '{ print $1 }')"
    test -n "$expected"
    test "$expected" = "$actual"
    tar -xJf "${task_tmp}/${NODE_ARCHIVE}" -C /opt
    mv "/opt/node-${NODE_VERSION}-linux-x64" "$NODE_ROOT"
    rm -rf "$task_tmp"
    trap - EXIT INT TERM
fi

ln -sfn "${NODE_ROOT}/bin/node" /usr/local/bin/node
ln -sfn "${NODE_ROOT}/bin/npm" /usr/local/bin/npm
ln -sfn "${NODE_ROOT}/bin/npx" /usr/local/bin/npx

if ! id -u english-srs >/dev/null 2>&1; then
    useradd --system --home-dir /opt/english-srs --shell /usr/sbin/nologin english-srs
fi

install -d -m 0750 -o english-srs -g english-srs /opt/english-srs
install -d -m 0700 -o english-srs -g english-srs /opt/english-srs/data
install -d -m 0700 -o english-srs -g english-srs /opt/english-srs/backups
install -d -m 0700 -o english-srs -g english-srs /opt/english-srs/logs

node --version
npm --version
caddy version
