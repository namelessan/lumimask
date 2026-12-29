# Lumi Mask (Native Apple Silicon UXP Plugin)

A **TK Lum-Mask**-style luminosity mask plugin built on **Adobe UXP Manifest v5 (`apiVersion: 2`)** so it runs **natively on Apple Silicon (`arm64`) in Adobe Photoshop 2022 (23.5.2)** — **no Rosetta, no Creative Cloud, no Adobe login, and no UXP Developer Tool required**.

## Features
- **SOURCE (`LUMINOSITY`)**: Captures the composite luminance of all visible layers into a temporary `Lumi Mask` group (zero clipboard usage, zero leftover temp channels). Clicking any mask button auto-captures the source if needed.
- **18 Luminosity Mask Presets** (full native 8/16/32-bit RGB, Grayscale, or Lab):
  - **Lights (`L1`–`L6`):** $x, x^2, x^3, x^4, x^5, x^6$
  - **Darks (`D1`–`D6`):** $(1-x)$ through $(1-x)^6$
  - **Midtones (`M1`–`M6`):** Expanded smooth midtones $m = 4x(1-x)$ (exact peak `1.0` at 50% gray), raised to powers `1, 2, 3, 4, 6, 9`.
  - Hold **Shift** when switching masks to keep your current invert/refinement values.
- **Preview & Quick Tools:** Before/after **Eye** toggle, **×** clear button, **Invert**, **Grayscale / Red Overlay** preview (red = selected area), and Photoshop's native **Levels… / Curves…** dialogs.
- **REFINE (collapsible):** Non-destructive **Blacks**, **Gamma**, **Whites**, and **Feather** sliders + **Reset**.
- **OUTPUT:**
  - **12 one-click auto-masked Adjustment Layers:** Curves, Levels, Brightness/Contrast, Hue/Saturation, Vibrance, Color Balance, Photo Filter, Exposure, Black & White, Selective Color, Gradient Map, Solid Color.
  - **Apply Mask**, **Selection**, **Channel**, **Dodge & Burn** (50% gray Soft Light + mask + Brush tool).
  - **Keep source** and **Invert output** toggles.
- **Single-step Undo (`Cmd+Z`)** via `suspendHistory` / `resumeHistory`.

---

## Install (macOS, Native Apple Silicon, No Creative Cloud)

```bash
chmod +x install-mac.sh uninstall-mac.sh
./install-mac.sh
```

What this does (no `sudo` required):
1. Copies `com.lumimask.ps.uxp` to `~/Library/Application Support/Adobe/UXP/Plugins/External/com.lumimask.ps.uxp_1.0.0`.
2. Safely registers it in `~/Library/Application Support/Adobe/UXP/PluginsInfo/v1/PS.json` (preserving any existing plugins).

Then:
1. Fully quit and relaunch **Adobe Photoshop 2022 (23.5.2)** natively (no Rosetta).
2. Open **Plugins → Lumi Mask**.

### Uninstall
```bash
./uninstall-mac.sh
```

---

## Troubleshooting
- **Plugin does not appear under `Plugins` menu:**
  Make sure Photoshop was completely quit (`Cmd+Q`) and relaunched after running `./install-mac.sh`. On some Photoshop 23.x builds without Creative Cloud, you can also enable Developer Mode once by creating `/Library/Application Support/Adobe/UXP/Developer/settings.json` containing `{"developer": true}` (note: requires `sudo`).
- **CMYK documents:**
  Convert to RGB, Grayscale, or Lab mode first.
