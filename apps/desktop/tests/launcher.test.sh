#!/usr/bin/env bash
# Run the real launcher in an empty checkout with a synthetic bundle and a
# controlled port probe. No CEF profile or developer toolchain is touched.
set -euo pipefail
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/desktop/tests" "$work/web/public" "$work/bin" "$work/tmp"
cp "$(dirname "$0")/build-popup.sh" "$work/desktop/tests/"
touch "$work/web/public/call-popup.html"
export TMPDIR="$work/tmp" marker="$work/launched" PATH="$work/bin:$PATH"
for name in bun bunx; do
  printf '#!/bin/sh\nexit 0\n' > "$work/bin/$name"
done
# macOS mktemp -d can use the Darwin user temp directory despite TMPDIR.
# Keep even deliberately unremovable mock profiles inside this test's tree.
cat > "$work/bin/mktemp" <<'STUB'
#!/usr/bin/env bash
exec /usr/bin/mktemp -d "$TMPDIR/popup.XXXXXXXX"
STUB
cat > "$work/bin/ditto" <<'STUB'
#!/usr/bin/env bash
mkdir -p "$2/Contents/MacOS"
cat > "$2/Contents/MacOS/app" <<'APP'
#!/usr/bin/env bash
if [[ -n "${helper:-}" ]]; then
  # A separate CEF helper owns profile files after the browser exits.
  mkdir -p "$HAZEL_CEF_TEST_PROFILE/Default"
  sleep 12 &
  echo "$!" > "$helper"
elif [[ -z "${collision:-}" ]]; then
  trap '' TERM
fi
echo "$HAZEL_DEVTOOLS_PORT" > "$marker"
# End even if a regression breaks the launcher's cleanup.
exec sleep 8
APP
chmod +x "$2/Contents/MacOS/app"
STUB
cat > "$work/bin/node" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == -e ]]; then
  printf %s "$probe"
  exit "$probe_status"
fi
for ((i=0; i<100; i++)); do
  if [[ -s "$marker" ]]; then exit "${verdict:-23}"; fi
  sleep 0.02
done
exit 24
STUB
cat > "$work/bin/rm" <<'STUB'
#!/usr/bin/env bash
if [[ -n "${collision:-}" && "$2" == "$TMPDIR/"* ]]; then
  if [[ ! -e "$collision" || "$collision" == *.permanent ]]; then
    touch "$collision"
    echo "rm: $2/profile/Default: Directory not empty" >&2
    exit 1
  fi
fi
exec /bin/rm "$@"
STUB
chmod +x "$work/bin/"*
launch() {
  result=0
  probe="$1" probe_status="$2" bash "$work/desktop/tests/build-popup.sh" || result=$?
}
for value in fail empty 0 65536 invalid; do
  case "$value" in
    fail) launch 12345 1 ;;
    empty) launch "" 0 ;;
    *) launch "$value" 0 ;;
  esac
  if [[ $result == 0 || -e "$marker" ]]; then echo "launched with $value probe" >&2; exit 1; fi
done
SECONDS=0
launch 12345 0
[[ $result == 23 && $(cat "$marker") == 12345 && $SECONDS -lt 7 ]]
[[ -z "$(ls -A "$work/tmp")" ]]
export helper="$work/child" collision="$work/collision" verdict=0
rm -f "$marker"
launch 12345 0
if [[ $result != 0 || ! -e "$collision" || -n "$(ls -A "$work/tmp")" ]]; then
  echo "Temporary profile cleanup failed after a successful verification" >&2
  exit 1
fi
[[ -s "$helper" ]]
if kill -0 "$(cat "$helper")" 2>/dev/null; then
  echo "Profile helper still running after launcher exit" >&2
  exit 1
fi
unset helper
export collision="$work/failure.permanent"
for verdict in 0 23; do
  rm -f "$marker"
  launch 12345 0 2>"$work/cleanup.err"
  grep -q 'profile/Default: Directory not empty' "$work/cleanup.err"
  if [[ $verdict == 0 ]]; then
    [[ $result == 1 ]]
  else
    [[ $result == "$verdict" ]]
  fi
done
echo "Popup launcher rejects invalid ports, stops helpers, cleans the profile and preserves verifier failures"
