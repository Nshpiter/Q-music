#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../ios"
udid=$(xcrun simctl list devices available -j | python3 -c 'import json,sys; devices=json.load(sys.stdin)["devices"]; print(next(d["udid"] for v in sorted(devices, reverse=True) if ".iOS-" in v for d in devices[v] if d["name"].startswith("iPhone") and d["isAvailable"]))')
xcrun simctl boot "$udid"
xcodebuild build -workspace LxMusicMobile.xcworkspace -scheme LxMusicMobile -configuration Release \
  -destination "id=$udid" -derivedDataPath "$RUNNER_TEMP/mobile-sim" -jobs 3 -quiet \
  ONLY_ACTIVE_ARCH=YES ARCHS="$(uname -m)" ENTRY_FILE=ios/LxMusicMobileTests/client.js
xcrun simctl bootstatus "$udid" -b
app="$RUNNER_TEMP/mobile-sim/Build/Products/Release-iphonesimulator/LxMusicMobile.app"
grep -aq 'ios-smoke-progress.txt' "$app/main.jsbundle" || { echo '缺少模拟器测试入口'; exit 1; }
identifier=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
xcrun simctl install "$udid" "$app"
xcrun simctl launch "$udid" "$identifier"
docs="$(xcrun simctl get_app_container "$udid" "$identifier" data)/Documents"
for attempt in $(seq 1 90); do
  if [[ -s "$docs/ios-smoke-result.txt" ]]; then
    cat "$docs/ios-smoke-result.txt"
    grep -Fxq 'ok' "$docs/ios-smoke-result.txt" && exit 0
    break
  fi
  sleep 1
done
cat "$docs/ios-smoke-progress.txt" || true
xcrun simctl io "$udid" screenshot "$RUNNER_TEMP/mobile-simulator.png" || true
xcrun simctl spawn "$udid" log show --last 3m --style compact --predicate 'process == "LxMusicMobile" AND (eventMessage CONTAINS[c] "JavaScript" OR eventMessage CONTAINS[c] "exception" OR eventMessage CONTAINS[c] "Invariant")' | tail -70 || true
exit 1

