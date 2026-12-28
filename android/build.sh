#!/usr/bin/env bash
# From the project root: npm run build, then bash android/build.sh
set -euo pipefail
cd "$(dirname "$0")/.."
tools=${ANDROID_BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/36.0.0}
jar=${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-36/android.jar}
if [[ ! -x "$tools/aapt2" || ! -f "$jar" ]]; then
  echo "Set ANDROID_HOME or ANDROID_BUILD_TOOLS and ANDROID_JAR (SDK 36)" >&2
  exit 1
fi
test -s dist/index.html || { echo 'Run npm run build first' >&2; exit 1; }
mkdir -p android/build
work=$(mktemp -d android/build/apk.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{test,classes,res/drawable-nodpi}
javac -encoding UTF-8 -d "$work/test" android/src/Release.java android/tests/ReleaseTest.java android/src/AlarmQueue.java android/tests/AlarmQueueTest.java
java -ea -cp "$work/test" ru.ritm.planner.AlarmQueueTest
java -ea -cp "$work/test" ru.ritm.planner.ReleaseTest
cp dist/512.png "$work/res/drawable-nodpi/ritm.png"
"$tools/aapt2" compile --dir android/res -o "$work/icons.zip"
"$tools/aapt2" compile --dir "$work/res" -o "$work/launcher.zip"
"$tools/aapt2" link -o "$work/base.apk" -I "$jar" --manifest android/AndroidManifest.xml \
  --java "$work" -A dist "$work/icons.zip" "$work/launcher.zip"
javac --release 11 -encoding UTF-8 -classpath "$jar" -d "$work/classes" \
  "$work/ru/ritm/planner/R.java" android/src/*.java
"$tools/d8" --release --min-api 26 --lib "$jar" --output "$work" "$work"/classes/ru/ritm/planner/*.class
zip -q -j "$work/base.apk" "$work/classes.dex"
"$tools/zipalign" 4 "$work/base.apk" "$work/aligned.apk"

# Never overwrite a previous signing identity. Keep this directory backed up separately.
keys=android/private
(
  umask 077
  mkdir -p "$keys"
  if [[ ! -e "$keys/signing.p12" && ! -e "$keys/password" ]]; then
    openssl rand -hex 32 > "$keys/password"
    keytool -genkeypair -storetype PKCS12 -keystore "$keys/signing.p12" \
      -storepass:file "$keys/password" -alias ritm -keyalg RSA -keysize 3072 \
      -validity 12000 -dname 'CN=Ritm Planner'
  fi
)
"$tools/apksigner" sign --ks "$keys/signing.p12" --ks-key-alias ritm \
  --ks-pass "file:$keys/password" --v4-signing-enabled false --out "$work/ritm.apk" "$work/aligned.apk"
ANDROID_BUILD_TOOLS="$tools" bash android/verify.sh "$work/ritm.apk"
mv "$work/ritm.apk" ritm.apk
