#!/usr/bin/env bash
set -euo pipefail

# Offline macOS installer for Lumi Mask (Native Apple Silicon UXP v5 Plugin)
# NO Creative Cloud, NO Adobe login, NO Rosetta, NO sudo required.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PLUGIN_ID="com.lumimask.ps.uxp"
PLUGIN_VERSION="1.0.0"
PLUGIN_NAME="Lumi Mask"
HOST_MIN_VERSION="23.3.0"

SRC_DIR="$SCRIPT_DIR/$PLUGIN_ID"
UXP_ROOT="$HOME/Library/Application Support/Adobe/UXP"
EXT_DIR="$UXP_ROOT/Plugins/External"
FOLDER_NAME="${PLUGIN_ID}_${PLUGIN_VERSION}"
DEST_DIR="$EXT_DIR/$FOLDER_NAME"
INFO_DIR="$UXP_ROOT/PluginsInfo/v1"
PS_JSON="$INFO_DIR/PS.json"

if [ ! -f "$SRC_DIR/manifest.json" ]; then
  echo "Error: Could not find $SRC_DIR/manifest.json"
  exit 1
fi

echo "Installing Lumi Mask (native Apple Silicon UXP v5, no Creative Cloud)..."

mkdir -p "$EXT_DIR" "$INFO_DIR"
rm -rf "$DEST_DIR"
cp -R "$SRC_DIR" "$DEST_DIR"

# Safely add or update plugin entry in PS.json (preserving any existing plugins)
/usr/bin/python3 - "$PS_JSON" "$PLUGIN_ID" "$PLUGIN_NAME" "$PLUGIN_VERSION" "$HOST_MIN_VERSION" "$FOLDER_NAME" <<'PY'
import json, os, sys

ps_json, plugin_id, name, version, host_min, folder_name = sys.argv[1:7]

data = {"plugins": []}
if os.path.exists(ps_json):
    try:
        with open(ps_json, "r", encoding="utf-8") as f:
            loaded = json.load(f)
            if isinstance(loaded, dict) and isinstance(loaded.get("plugins"), list):
                data = loaded
    except Exception as e:
        backup = ps_json + ".bak"
        os.replace(ps_json, backup)
        print(f"Warning: Existing PS.json could not be parsed; backed up to {backup}")

entry = {
    "hostMinVersion": host_min,
    "name": name,
    "path": f"$localPlugins/External/{folder_name}",
    "pluginId": plugin_id,
    "status": "enabled",
    "type": "uxp",
    "versionString": version,
}

plugins = [p for p in data["plugins"] if p.get("pluginId") != plugin_id]
plugins.append(entry)
data["plugins"] = plugins

with open(ps_json, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
PY

echo ""
echo "Installed plugin files to:"
echo "  $DEST_DIR"
echo "Registered in:"
echo "  $PS_JSON"
echo ""
echo "Next steps:"
echo "  1. Fully quit and relaunch Adobe Photoshop 2022 (23.5.2) natively (no Rosetta)."
echo "  2. Open Plugins > Lumi Mask."
