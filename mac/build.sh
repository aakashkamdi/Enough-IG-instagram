#!/bin/sh
# Builds mac/build/Enough.app. For Apple silicon. Needs macOS 15.4 and Xcode 16.3 or its command line tools.
set -eu
cd "$(dirname "$0")"
app=build/Enough.app/Contents
rm -rf build
mkdir -p "$app/MacOS" "$app/Resources"
swiftc -swift-version 5 -O -target arm64-apple-macos15.4 main.swift -o "$app/MacOS/Enough"
mkdir build/Enough.iconset
cp ../extension/icon128.png build/Enough.iconset/icon_128x128.png
iconutil -c icns build/Enough.iconset -o "$app/Resources/Enough.icns"
cp -R ../extension "$app/Resources/extension"
# Only here: in Chrome this permission would show people a warning for something it never uses.
sed -i '' 's/"permissions": \[/&"nativeMessaging", /' "$app/Resources/extension/manifest.json"
grep -q nativeMessaging "$app/Resources/extension/manifest.json"
# The app has the extension's version.
version=$(plutil -extract version raw -o - ../extension/manifest.json)
sed "s/VERSION/$version/" Info.plist > "$app/Info.plist"
plutil -lint "$app/Info.plist"
cp check.js "$app/Resources/"
codesign --force --sign - build/Enough.app
echo "Built mac/build/Enough.app"
