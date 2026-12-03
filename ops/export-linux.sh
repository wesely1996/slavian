#!/usr/bin/env bash
# Exports the Linux build of the Godot client: one Slavian.x86_64 with the
# game packed inside, in a .tar.gz (which keeps it executable).
#
#   ops/export-linux.sh build/slavian-0.27.1-linux.tar.gz
#
# Needs `godot` on the PATH (or $GODOT) and Godot's Linux export templates
# (ops/ci/install-godot.sh --linux).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
out=$(realpath -m "${1:?usage: $0 <output.tar.gz>}")
godot=${GODOT:-godot}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

"$godot" --headless --path "$root/client" --import
"$godot" --headless --path "$root/client" --export-release "Linux" "$work/Slavian.x86_64"
# Godot can log an export error and still exit 0, so check the result.
if [[ ! -s "$work/Slavian.x86_64" ]]; then
  echo "Export failed: Slavian.x86_64 was not created" >&2
  exit 1
fi
chmod +x "$work/Slavian.x86_64"
mkdir -p "$(dirname "$out")"
rm -f "$out"
tar -C "$work" -czf "$out" Slavian.x86_64
echo "Wrote $out"
