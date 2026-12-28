#!/bin/sh
# Builds mac/build/Enough.app. Needs macOS 15.4 and Xcode 16.3 or its command line tools.
set -eu
cd "$(dirname "$0")"
app=build/Enough.app/Contents
rm -rf build
mkdir -p "$app/MacOS" "$app/Resources"
swiftc -swift-version 5 -O -g -target "$(uname -m)-apple-macos15.4" main.swift -o "$app/MacOS/Enough"
cp Info.plist "$app/"
cp check.js "$app/Resources/"
cp -R ../extension "$app/Resources/extension"
codesign --force --sign - build/Enough.app
echo "Built mac/build/Enough.app"
