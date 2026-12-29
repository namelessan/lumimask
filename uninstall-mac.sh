#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="com.lumimask.ps.uxp"
PLUGIN_VERSION="1.0.0"
UXP_ROOT="$HOME/Library/Application Support/Adobe/UXP"
DEST_DIR="$UXP_ROOT/Plugins/External/${PLUGIN_ID}_${PLUGIN_VERSION}"
PS_JSON="$UXP_ROOT/PluginsInfo/v1/PS.json"

if [ -d "$DEST_DIR" ]; then
  rm -rf "$DEST_DIR"
  echo "Removed $DEST_DIR"
else
  echo "Plugin folder not found at $DEST_DIR"
fi

if [ -f "$PS_JSON" ]; then
  /usr/bin/python3 - "$PS_JSON" "$PLUGIN_ID" <<'PY'
import json, sys

ps_json, plugin_id = sys.argv[1:3]
try:
    with open(ps_json, "r", encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, dict) and isinstance(data.get("plugins"), list):
        data["plugins"] = [p for p in data["plugins"] if p.get("pluginId") != plugin_id]
        with open(ps_json, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
        print(f"Removed {plugin_id} entry from {ps_json}")
except Exception as e:
    print(f"Warning: Could not update {ps_json}: {e}")
PY
fi

echo "Restart Adobe Photoshop to finish uninstalling."
