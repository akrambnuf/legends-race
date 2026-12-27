#!/bin/sh
# Copies Three.js 0.170.0 into web/vendor so the app needs no network at run time.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
npm pack three@0.170.0 --pack-destination "$tmp" >/dev/null
tar -xzf "$tmp"/three-0.170.0.tgz -C "$tmp"
mkdir -p web/vendor
cp "$tmp"/package/build/three.module.js web/vendor/
cp -r "$tmp"/package/examples/jsm web/vendor/
cp "$tmp"/package/LICENSE web/vendor/THREE-LICENSE.txt
rm -rf "$tmp"
