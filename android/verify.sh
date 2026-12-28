#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tools=${ANDROID_BUILD_TOOLS:?"Set ANDROID_BUILD_TOOLS to the SDK build-tools directory"}
apk=${1:-ritm.apk}
"$tools/apksigner" verify --verbose "$apk"
"$tools/zipalign" -c 4 "$apk"
badging=$("$tools/aapt2" dump badging "$apk")
grep -Fq "package: name='ru.ritm.planner'" <<< "$badging"
grep -Eq "(minSdkVersion|sdkVersion): *'?26'?" <<< "$badging"
grep -Eq "targetSdkVersion: *'?3[56]'?" <<< "$badging"
grep -Fq 'android.permission.POST_NOTIFICATIONS' <<< "$badging"
grep -Fq 'android.permission.RECEIVE_BOOT_COMPLETED' <<< "$badging"
if grep -Fq 'application-debuggable' <<< "$badging"; then exit 1; fi
unzip -p "$apk" assets/index.html | cmp - dist/index.html
unzip -p "$apk" classes.dex > /dev/null
unzip -Z1 "$apk" | while read -r entry; do
  case "$entry" in
    assets/192.png|assets/512.png|assets/index.html|assets/licenses.txt|assets/manifest.webmanifest|\
    assets/sw.js|assets/mic-processor.js|assets/assets/*.js|assets/assets/*.css|assets/assets/*.woff2)
      cmp "dist/${entry#assets/}" <(unzip -p "$apk" "$entry") ;;
    classes.dex|AndroidManifest.xml|resources.arsc|res/*|META-INF/*) ;;
    *) echo "Unexpected APK file: $entry" >&2; exit 1 ;;
  esac
done
echo "APK verified"
