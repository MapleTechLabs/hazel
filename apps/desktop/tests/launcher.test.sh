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
cat > "$work/bin/ditto" <<'STUB'
#!/usr/bin/env bash
mkdir -p "$2/Contents/MacOS"
cat > "$2/Contents/MacOS/app" <<'APP'
#!/usr/bin/env bash
trap '' TERM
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
  if [[ -s "$marker" ]]; then exit 23; fi
  sleep 0.02
done
exit 24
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
echo "Popup launcher rejects invalid ports, bounds shutdown and preserves the verifier status"
