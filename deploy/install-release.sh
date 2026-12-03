#!/bin/sh
set -eu

PROJECT_ROOT="/opt/english-srs"
RELEASE_ARCHIVE="${PROJECT_ROOT}/deploy/english-srs-release.tar.gz"

test -f "$RELEASE_ARCHIVE"
tar -xzf "$RELEASE_ARCHIVE" -C "$PROJECT_ROOT"
cd "$PROJECT_ROOT"
/usr/local/bin/npm ci --omit=dev

install -d -m 0700 -o english-srs -g english-srs data logs backups/data
chown -R root:english-srs package.json package-lock.json server.mjs src public scripts deploy node_modules
chown -R english-srs:english-srs data logs backups/data
chown root:english-srs "$PROJECT_ROOT"
chmod 0750 "$PROJECT_ROOT"
date --iso-8601=seconds > .release-state
chown root:english-srs .release-state

/usr/local/bin/node --no-warnings -e \
    'const {DatabaseSync}=require("node:sqlite"); const db=new DatabaseSync("data/english-srs.sqlite",{readOnly:true}); const result=db.prepare("PRAGMA integrity_check").get(); if(result.integrity_check!=="ok") process.exit(1); console.log(result); db.close()'
