#!/bin/sh
# Builds mac/build/Enough.app. Needs macOS 15.4 and Xcode 16.3 or its command line tools.
set -eu
cd "$(dirname "$0")"
app=build/Enough.app/Contents
rm -rf build
mkdir -p "$app/MacOS" "$app/Resources"
for cpu in arm64 x86_64; do
  swiftc -swift-version 5 -O -target "$cpu-apple-macos15.4" main.swift -o "build/Enough-$cpu"
done
lipo -create build/Enough-arm64 build/Enough-x86_64 -output "$app/MacOS/Enough"
mkdir build/Enough.iconset
cp ../extension/icon128.png build/Enough.iconset/icon_128x128.png
iconutil -c icns build/Enough.iconset -o "$app/Resources/Enough.icns"
cp -R ../extension "$app/Resources/extension"
# Only here: in Chrome this permission would show people a warning for something it never uses.
sed -i '' 's/"permissions": \[/&"nativeMessaging", /' "$app/Resources/extension/manifest.json"
grep -q nativeMessaging "$app/Resources/extension/manifest.json"
cp Info.plist "$app/"
cp check.js "$app/Resources/"
codesign --force --sign - build/Enough.app
echo "Built mac/build/Enough.app"
