/* Lumi Mask — Native Photoshop UXP (Manifest v5, API v2) Engine
 * Runs natively on Apple Silicon (arm64) in Photoshop 23.3+ (including 23.5.2).
 * Zero Creative Cloud runtime dependency, zero external libraries.
 *
 * All luminosity masks (Lights L1-L6, Darks D1-D6, Midtones M1-M6) are computed
 * at the document's full native bit depth (8-bit, 16-bit, or 32-bit).
 */
(function (global) {
  "use strict";

  var ps = require("photoshop");
  var app = ps.app;
  var action = ps.action;
  var core = ps.core;
  var constants = ps.constants;

  var GROUP_NAME = "Lumi Mask";
  var SOURCE_NAME = "LM Source";
  var BASE_NAME = "LM Base";
  var PREVIEW_NAME = "LM Mask Preview";
  var OVERLAY_NAME = "LM Red Overlay";
  var TMP_CHANNEL_NAME = "~LM_TMP_SEL";

  var MASK_LABELS = {
    L1: "Lights 1",   L2: "Lights 2",   L3: "Lights 3",
    L4: "Lights 4",   L5: "Lights 5",   L6: "Lights 6",
    D1: "Darks 1",    D2: "Darks 2",    D3: "Darks 3",
    D4: "Darks 4",    D5: "Darks 5",    D6: "Darks 6",
    M1: "Midtones 1", M2: "Midtones 2", M3: "Midtones 3",
    M4: "Midtones 4", M5: "Midtones 5", M6: "Midtones 6"
  };

  var ADJ_NAMES = {
    curves: "Curves",
    levels: "Levels",
    brightnessContrast: "Brightness/Contrast",
    hueSaturation: "Hue/Saturation",
    vibrance: "Vibrance",
    colorBalance: "Color Balance",
    photoFilter: "Photo Filter",
    exposure: "Exposure",
    blackAndWhite: "Black & White",
    selectiveColor: "Selective Color",
    gradientMap: "Gradient Map",
    solidColor: "Solid Color"
  };

  // Per-document state kept in memory
  var targetLayerIds = {};
  var docStates = {};

  function bp(commands, options) {
    return action.batchPlay(commands, options || { synchronousExecution: false });
  }

  function ensureDoc() {
    if (!app.documents || app.documents.length === 0) {
      throw new Error("Open an image in Photoshop first.");
    }
    var doc = app.activeDocument;
    var mode = String(doc.mode);
    if (
      mode !== "RGBColorMode" &&
      mode !== "grayscaleMode" &&
      mode !== "labColorMode"
    ) {
      throw new Error("Convert document to RGB, Grayscale, or Lab mode for luminosity masking.");
    }
    return doc;
  }

  function getModeKey(doc) {
    var m = String(doc.mode);
    if (m === "grayscaleMode") return "gray";
    if (m === "labColorMode") return "lab";
    return "rgb";
  }

  function getBitDepthNumber(doc) {
    var b = String(doc.bitsPerChannel);
    if (b.indexOf("16") !== -1) return 16;
    if (b.indexOf("32") !== -1) return 32;
    return 8;
  }

  function getDocState(doc) {
    if (!docStates[doc.id]) {
      docStates[doc.id] = {
        maskId: null,
        inverted: false,
        blackPt: 0,
        gamma: 1.0,
        whitePt: 255,
        blurPx: 0,
        overlayMode: "gray"
      };
    }
    return docStates[doc.id];
  }

  function findLayerByName(parent, name) {
    var layers = parent.layers;
    if (!layers) return null;
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].name === name) return layers[i];
    }
    return null;
  }

  function getPreviewGroup(doc) {
    return findLayerByName(doc, GROUP_NAME);
  }

  function isInsidePreviewGroup(layer) {
    var p = layer;
    while (p) {
      if (p.name === GROUP_NAME) return true;
      p = p.parent;
    }
    return false;
  }

  function rememberTargetLayer(doc) {
    try {
      var active = doc.activeLayers && doc.activeLayers[0];
      if (active && !isInsidePreviewGroup(active)) {
        targetLayerIds[doc.id] = active.id;
      }
    } catch (e) {}
  }

  async function selectLayerById(id) {
    if (id === undefined || id === null) return false;
    try {
      await bp([
        {
          _obj: "select",
          _target: [{ _ref: "layer", _id: id }],
          makeVisible: false
        }
      ]);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function restoreTargetLayer(doc) {
    var tid = targetLayerIds[doc.id];
    if (tid !== undefined && tid !== null) {
      var ok = await selectLayerById(tid);
      if (ok && doc.activeLayers && doc.activeLayers[0]) {
        return doc.activeLayers[0];
      }
    }
    if (doc.layers && doc.layers.length > 0) {
      await selectLayerById(doc.layers[0].id);
      return doc.layers[0];
    }
    return null;
  }

  async function safeDeselect() {
    try {
      await bp([
        {
          _obj: "set",
          _target: [{ _ref: "channel", _property: "selection" }],
          to: { _enum: "ordinal", _value: "none" }
        }
      ]);
    } catch (e) {}
  }

  async function selectAll() {
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "channel", _property: "selection" }],
        to: { _enum: "ordinal", _value: "allEnum" }
      }
    ]);
  }

  async function selectCompositeChannel(doc) {
    var mk = getModeKey(doc);
    var chVal = mk === "gray" ? "black" : (mk === "lab" ? "lab" : "RGB");
    await bp([
      {
        _obj: "select",
        _target: [{ _ref: "channel", _enum: "channel", _value: chVal }]
      }
    ]);
  }

  async function removeChannelIfExists(name) {
    try {
      await bp([
        {
          _obj: "delete",
          _target: [{ _ref: "channel", _name: name }]
        }
      ]);
    } catch (e) {}
  }

  async function removeLayerById(id) {
    try {
      await bp([
        {
          _obj: "delete",
          _target: [{ _ref: "layer", _id: id }]
        }
      ]);
    } catch (e) {}
  }

  async function setLayerVisible(id, visible) {
    await bp([
      {
        _obj: visible ? "show" : "hide",
        null: [{ _ref: "layer", _id: id }]
      }
    ]);
  }

  async function renameActiveLayer(name) {
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "layer", name: name }
      }
    ]);
  }

  async function duplicateLayerById(id) {
    var res = await bp([
      {
        _obj: "duplicate",
        _target: [{ _ref: "layer", _id: id }]
      }
    ]);
    var newId = (res && res[0] && res[0].ID && res[0].ID[0]) ? res[0].ID[0] : null;
    if (newId === null) {
      var active = app.activeDocument.activeLayers[0];
      newId = active ? active.id : null;
    }
    return newId;
  }

  async function setActiveBlendMode(mode) {
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "layer", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "layer", mode: { _enum: "blendMode", _value: mode } }
      }
    ]);
  }

  async function mergeActiveDown() {
    await bp([{ _obj: "mergeLayersNew" }]);
    var active = app.activeDocument.activeLayers[0];
    return active ? active.id : null;
  }

  async function invertActiveLayer() {
    await bp([{ _obj: "invert" }]);
  }

  async function fillActiveLayerRGB(doc, r, g, b) {
    // ActionManager fill keeps Foreground/Background swatches untouched.
    var mk = getModeKey(doc);
    var colorObj;
    if (mk === "gray") {
      var lum = Math.round((0.299 * r + 0.587 * g + 0.114 * b) / 255 * 100);
      colorObj = { _obj: "grayscale", gray: 100 - lum };
    } else if (mk === "lab") {
      var lVal = (0.299 * r + 0.587 * g + 0.114 * b) / 255 * 100;
      colorObj = { _obj: "labColor", luminance: lVal, a: 0, b: 0 };
    } else {
      // Note: Photoshop descriptors spell green as "grain"
      colorObj = { _obj: "RGBColor", red: r, grain: g, blue: b };
    }
    await bp([
      {
        _obj: "fill",
        using: { _enum: "fillContents", _value: "color" },
        color: colorObj,
        opacity: { _unit: "percentUnit", _value: 100 },
        mode: { _enum: "blendMode", _value: "normal" }
      }
    ]);
  }

  async function loadCompositeLuminosity(doc) {
    var mk = getModeKey(doc);
    if (mk === "gray") {
      await bp([
        {
          _obj: "set",
          _target: [{ _ref: "channel", _property: "selection" }],
          to: { _ref: "channel", _enum: "channel", _value: "black" }
        },
        { _obj: "inverse" }
      ]);
      return;
    }
    var srcVal = mk === "lab" ? "lightness" : "RGB";
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "channel", _property: "selection" }],
        to: { _ref: "channel", _enum: "channel", _value: srcVal }
      }
    ]);
  }

  async function readLayerIntoAlphaChannel(doc, layerId, layerName, channelName) {
    // Isolate a single layer via Apply Image so no other layers interfere.
    var prevActive = doc.activeLayers && doc.activeLayers[0];
    var prevActiveId = prevActive ? prevActive.id : null;
    var layerObj = findLayerByName(getPreviewGroup(doc) || doc, layerName);
    var wasHidden = layerObj && !layerObj.visible;
    if (wasHidden) await setLayerVisible(layerId, true);

    await removeChannelIfExists(channelName);
    await bp([
      { _obj: "make", new: { _class: "channel" } },
      {
        _obj: "set",
        _target: [{ _ref: "channel", _enum: "ordinal", _value: "targetEnum" }],
        to: { _obj: "channel", name: channelName }
      },
      {
        _obj: "select",
        _target: [{ _ref: "channel", _name: channelName }]
      }
    ]);

    var mk = getModeKey(doc);
    var srcCh = mk === "gray" ? "black" : (mk === "lab" ? "lightness" : "red");

    await bp([
      {
        _obj: "applyImageEvent",
        with: {
          _obj: "calculation",
          to: {
            _ref: [
              { _ref: "channel", _enum: "channel", _value: srcCh },
              { _ref: "layer", _name: layerName }
            ]
          },
          calculation: { _enum: "calculationType", _value: "normal" },
          opacity: { _unit: "percentUnit", _value: 100 },
          preserveTransparency: false
        }
      }
    ]);

    if (wasHidden) await setLayerVisible(layerId, false);
    await selectCompositeChannel(doc);
    if (prevActiveId !== null) await selectLayerById(prevActiveId);
  }

  async function moveLayerRelative(layerId, targetId, placement) {
    var doc = app.activeDocument;
    var group = getPreviewGroup(doc);
    var src = (group && findLayerById(group, layerId)) || findLayerById(doc, layerId);
    var tgt = (group && findLayerById(group, targetId)) || findLayerById(doc, targetId);
    if (src && tgt) {
      src.move(tgt, placement);
    }
  }

  function findLayerById(parent, id) {
    if (!parent || !parent.layers) return null;
    for (var i = 0; i < parent.layers.length; i++) {
      if (parent.layers[i].id === id) return parent.layers[i];
    }
    return null;
  }

  async function dupAndMergeBlend(layerId, blendMode) {
    await selectLayerById(layerId);
    var topId = await duplicateLayerById(layerId);
    await moveLayerRelative(topId, layerId, constants.ElementPlacement.PLACEBEFORE);
    await selectLayerById(topId);
    await setActiveBlendMode(blendMode);
    return await mergeActiveDown();
  }

  async function multiplyPair(baseId, factorId) {
    await selectLayerById(factorId);
    var topId = await duplicateLayerById(factorId);
    await setLayerVisible(topId, true);
    await moveLayerRelative(topId, baseId, constants.ElementPlacement.PLACEBEFORE);
    await selectLayerById(topId);
    await setActiveBlendMode("multiply");
    return await mergeActiveDown();
  }

  async function applyLevels(blackPt, gamma, whitePt) {
    var b = Math.max(0, Math.min(253, Math.round(Number(blackPt) || 0)));
    var w = Math.max(b + 2, Math.min(255, Math.round(Number(whitePt) || 255)));
    var g = Math.max(0.1, Math.min(9.99, Number(gamma) || 1.0));
    if (b === 0 && w === 255 && Math.abs(g - 1.0) < 0.005) return;

    await bp([
      {
        _obj: "levels",
        adjustment: [
          {
            _obj: "levelsAdjustment",
            channel: { _ref: "channel", _enum: "channel", _value: "composite" },
            input: [b, w],
            gamma: g
          }
        ]
      }
    ]);
  }

  async function applyGaussianBlur(blurPx) {
    var r = Number(blurPx) || 0;
    if (r <= 0) return;
    await bp([
      {
        _obj: "gaussianBlur",
        radius: { _unit: "pixelsUnit", _value: r }
      }
    ]);
  }

  async function removeLayerMaskIfPresent() {
    try {
      await bp([
        {
          _obj: "delete",
          _target: [{ _ref: "channel", _enum: "channel", _value: "mask" }],
          apply: false
        }
      ]);
    } catch (e) {}
  }

  async function addMaskFromSelection() {
    await bp([
      {
        _obj: "make",
        new: { _class: "channel" },
        at: { _ref: "channel", _enum: "channel", _value: "mask" },
        using: { _enum: "userMaskEnabled", _value: "revealSelection" }
      }
    ]);
  }

  async function createRedOverlayLayer(doc, group, previewLayer) {
    var existing = findLayerByName(group, OVERLAY_NAME);
    if (existing) await removeLayerById(existing.id);

    await readLayerIntoAlphaChannel(doc, previewLayer.id, PREVIEW_NAME, TMP_CHANNEL_NAME);
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "channel", _property: "selection" }],
        to: { _ref: "channel", _name: TMP_CHANNEL_NAME }
      }
    ]);
    await removeChannelIfExists(TMP_CHANNEL_NAME);

    await bp([
      {
        _obj: "make",
        _target: [{ _ref: "contentLayer" }],
        using: {
          _obj: "contentLayer",
          name: OVERLAY_NAME,
          type: {
            _obj: "solidColorLayer",
            color: { _obj: "RGBColor", red: 229, grain: 34, blue: 34 }
          }
        }
      }
    ]);

    var overlay = doc.activeLayers[0];
    if (overlay) {
      await bp([
        {
          _obj: "set",
          _target: [{ _ref: "layer", _id: overlay.id }],
          to: { _obj: "layer", opacity: { _unit: "percentUnit", _value: 55 } }
        }
      ]);
      overlay.move(previewLayer, constants.ElementPlacement.PLACEBEFORE);
    }
    await safeDeselect();
  }

  async function syncOverlayVisibility(doc, group, st) {
    var preview = findLayerByName(group, PREVIEW_NAME);
    var overlay = findLayerByName(group, OVERLAY_NAME);
    if (!preview) return;

    if (st.overlayMode === "red" && getModeKey(doc) === "rgb") {
      if (!overlay) {
        await createRedOverlayLayer(doc, group, preview);
        overlay = findLayerByName(group, OVERLAY_NAME);
      }
      await setLayerVisible(preview.id, false);
      if (overlay) await setLayerVisible(overlay.id, true);
    } else {
      if (overlay) await removeLayerById(overlay.id);
      await setLayerVisible(preview.id, true);
    }
  }

  /* ---------------- Core Operations ---------------- */
  async function doCaptureSource(doc) {
    rememberTargetLayer(doc);
    await safeDeselect();
    await removeChannelIfExists(TMP_CHANNEL_NAME);

    var oldGroup = getPreviewGroup(doc);
    if (oldGroup) await removeLayerById(oldGroup.id);

    // Ensure composite channel is active before capturing luminance
    await selectCompositeChannel(doc);
    await loadCompositeLuminosity(doc);
    await bp([
      {
        _obj: "duplicate",
        _target: [{ _ref: "channel", _property: "selection" }],
        name: TMP_CHANNEL_NAME
      }
    ]);
    await safeDeselect();

    // Create top-level "Lumi Mask" group (never nested inside user groups)
    if (doc.layers && doc.layers.length > 0) {
      await selectLayerById(doc.layers[0].id);
    }
    await bp([
      {
        _obj: "make",
        _target: [{ _ref: "layerSection" }],
        using: { _obj: "layerSection", name: GROUP_NAME }
      }
    ]);
    var group = getPreviewGroup(doc);
    if (!group) {
      var activeGrp = doc.activeLayers[0];
      if (activeGrp && doc.layers && doc.layers.length > 0 && activeGrp.parent && activeGrp.parent.id !== doc.id) {
        activeGrp.move(doc.layers[0], constants.ElementPlacement.PLACEBEFORE);
      }
      group = getPreviewGroup(doc) || activeGrp;
    }

    // Create "LM Source" pixel layer inside group
    await selectLayerById(group.id);
    await bp([
      {
        _obj: "make",
        _target: [{ _ref: "layer" }],
        using: { _obj: "layer", name: SOURCE_NAME }
      }
    ]);
    var srcLayer = doc.activeLayers[0];
    if (srcLayer && (!srcLayer.parent || srcLayer.parent.id !== group.id)) {
      srcLayer.move(group, constants.ElementPlacement.PLACEINSIDE);
    }

    // Fill black, load luminance selection, fill white => exact native bit-depth grayscale
    await selectLayerById(srcLayer.id);
    await selectAll();
    await fillActiveLayerRGB(doc, 0, 0, 0);
    await bp([
      {
        _obj: "set",
        _target: [{ _ref: "channel", _property: "selection" }],
        to: { _ref: "channel", _name: TMP_CHANNEL_NAME }
      }
    ]);
    await fillActiveLayerRGB(doc, 255, 255, 255);
    await safeDeselect();
    await removeChannelIfExists(TMP_CHANNEL_NAME);
    await selectCompositeChannel(doc);

    var st = getDocState(doc);
    st.maskId = null;
    st.inverted = false;
    st.blackPt = 0;
    st.gamma = 1.0;
    st.whitePt = 255;
    st.blurPx = 0;

    return {
      ok: true,
      message: "Source captured (" + getBitDepthNumber(doc) + "-bit)",
      bitDepth: getBitDepthNumber(doc),
      hasSource: true,
      state: Object.assign({}, st)
    };
  }

  async function computeMaskBaseLayer(group, srcLayer, maskId) {
    var type = maskId.charAt(0);
    var level = parseInt(maskId.charAt(1), 10);
    if (isNaN(level) || level < 1 || level > 6) level = 1;

    var oldBase = findLayerByName(group, BASE_NAME);
    if (oldBase) await removeLayerById(oldBase.id);

    await selectLayerById(srcLayer.id);
    var workId = await duplicateLayerById(srcLayer.id);
    await setLayerVisible(workId, true);
    await moveLayerRelative(workId, srcLayer.id, constants.ElementPlacement.PLACEBEFORE);

    var helperId = null;

    if (type === "L") {
      // L1=x, L2=x^2, L3=x^3, L4=x^4, L5=x^5, L6=x^6
      if (level === 2) {
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level === 3) {
        workId = await multiplyPair(workId, srcLayer.id);
        workId = await multiplyPair(workId, srcLayer.id);
      } else if (level === 4) {
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level === 5) {
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await multiplyPair(workId, srcLayer.id);
      } else if (level === 6) {
        workId = await multiplyPair(workId, srcLayer.id);
        workId = await multiplyPair(workId, srcLayer.id);
        workId = await dupAndMergeBlend(workId, "multiply");
      }
    } else if (type === "D") {
      // D1=1-x, D2=(1-x)^2 ... D6=(1-x)^6
      await selectLayerById(workId);
      await invertActiveLayer();
      if (level === 2) {
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level >= 3) {
        helperId = await duplicateLayerById(workId);
        await setLayerVisible(helperId, false);
        if (level === 3) {
          workId = await multiplyPair(workId, helperId);
          workId = await multiplyPair(workId, helperId);
        } else if (level === 4) {
          workId = await dupAndMergeBlend(workId, "multiply");
          workId = await dupAndMergeBlend(workId, "multiply");
        } else if (level === 5) {
          workId = await dupAndMergeBlend(workId, "multiply");
          workId = await dupAndMergeBlend(workId, "multiply");
          workId = await multiplyPair(workId, helperId);
        } else if (level === 6) {
          workId = await multiplyPair(workId, helperId);
          workId = await multiplyPair(workId, helperId);
          workId = await dupAndMergeBlend(workId, "multiply");
        }
        await removeLayerById(helperId);
      }
    } else if (type === "M") {
      // Expanded Smooth Tony Kuyper Midtones: m = 4 * x * (1 - x)
      // M1=m, M2=m^2, M3=m^3, M4=m^4, M5=m^6, M6=m^9
      await selectLayerById(srcLayer.id);
      var invId = await duplicateLayerById(srcLayer.id);
      await setLayerVisible(invId, true);
      await moveLayerRelative(invId, workId, constants.ElementPlacement.PLACEBEFORE);
      await selectLayerById(invId);
      await invertActiveLayer();
      await setActiveBlendMode("multiply");
      workId = await mergeActiveDown(); // x*(1-x)

      workId = await dupAndMergeBlend(workId, "linearDodge"); // 2x(1-x)
      workId = await dupAndMergeBlend(workId, "linearDodge"); // 4x(1-x)

      if (level === 2) {
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level === 3) {
        helperId = await duplicateLayerById(workId);
        await setLayerVisible(helperId, false);
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await multiplyPair(workId, helperId);
        await removeLayerById(helperId);
      } else if (level === 4) {
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level === 5) {
        helperId = await duplicateLayerById(workId);
        await setLayerVisible(helperId, false);
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await multiplyPair(workId, helperId);
        await removeLayerById(helperId);
        workId = await dupAndMergeBlend(workId, "multiply");
      } else if (level === 6) {
        helperId = await duplicateLayerById(workId);
        await setLayerVisible(helperId, false);
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await multiplyPair(workId, helperId);
        await removeLayerById(helperId);
        var m3Id = await duplicateLayerById(workId);
        await setLayerVisible(m3Id, false);
        workId = await dupAndMergeBlend(workId, "multiply");
        workId = await multiplyPair(workId, m3Id);
        await removeLayerById(m3Id);
      }
    }

    await selectLayerById(workId);
    await renameActiveLayer(BASE_NAME);
    await setLayerVisible(workId, false);
    return workId;
  }

  async function rebuildPreviewFromBase(doc, group, st) {
    var base = findLayerByName(group, BASE_NAME);
    if (!base) return;

    var oldPreview = findLayerByName(group, PREVIEW_NAME);
    if (oldPreview) await removeLayerById(oldPreview.id);
    var oldOverlay = findLayerByName(group, OVERLAY_NAME);
    if (oldOverlay) await removeLayerById(oldOverlay.id);

    await selectLayerById(base.id);
    var previewId = await duplicateLayerById(base.id);
    await renameActiveLayer(PREVIEW_NAME);
    await setLayerVisible(previewId, true);
    await moveLayerRelative(previewId, base.id, constants.ElementPlacement.PLACEBEFORE);
    await selectLayerById(previewId);

    if (st.inverted) {
      await invertActiveLayer();
    }
    await applyLevels(st.blackPt, st.gamma, st.whitePt);
    await applyGaussianBlur(st.blurPx);
    await syncOverlayVisibility(doc, group, st);
  }

  function makeAdjustmentDescriptor(typeKey, layerName) {
    var typeObj;
    switch (typeKey) {
      case "curves":
        typeObj = { _obj: "curves" };
        break;
      case "levels":
        typeObj = { _obj: "levels" };
        break;
      case "brightnessContrast":
        typeObj = { _obj: "brightnessEvent", brightness: 0, center: 0, useLegacy: false };
        break;
      case "hueSaturation":
        typeObj = { _obj: "hueSaturation", colorize: false };
        break;
      case "vibrance":
        typeObj = { _obj: "vibrance", vibrance: 0, saturation: 0 };
        break;
      case "colorBalance":
        typeObj = {
          _obj: "colorBalance",
          shadowLevels: [0, 0, 0],
          midtoneLevels: [0, 0, 0],
          highlightLevels: [0, 0, 0],
          preserveLuminosity: true
        };
        break;
      case "photoFilter":
        typeObj = {
          _obj: "photoFilter",
          color: { _obj: "labColor", luminance: 67.06, a: 32, b: 120 },
          density: 25,
          preserveLuminosity: true
        };
        break;
      case "exposure":
        typeObj = { _obj: "exposure", exposure: 0.0, offset: 0.0, gammaCorrection: 1.0 };
        break;
      case "blackAndWhite":
        typeObj = {
          _obj: "blackAndWhite",
          red: 40, yellow: 60, grain: 40, cyan: 60, blue: 20, magenta: 80,
          useTint: false
        };
        break;
      case "selectiveColor":
        typeObj = { _obj: "selectiveColor" };
        break;
      case "gradientMap":
        typeObj = {
          _obj: "gradientMapClass",
          gradient: {
            _obj: "gradientClassEvent",
            name: "Black, White",
            gradientForm: { _enum: "gradientForm", _value: "customStops" },
            interpolation: 4096,
            colors: [
              {
                _obj: "colorStop",
                color: { _obj: "RGBColor", red: 0, grain: 0, blue: 0 },
                type: { _enum: "colorStopType", _value: "userStop" },
                location: 0,
                midpoint: 50
              },
              {
                _obj: "colorStop",
                color: { _obj: "RGBColor", red: 255, grain: 255, blue: 255 },
                type: { _enum: "colorStopType", _value: "userStop" },
                location: 4096,
                midpoint: 50
              }
            ],
            transparency: [
              { _obj: "transferSpec", opacity: { _unit: "percentUnit", _value: 100 }, location: 0, midpoint: 50 },
              { _obj: "transferSpec", opacity: { _unit: "percentUnit", _value: 100 }, location: 4096, midpoint: 50 }
            ]
          }
        };
        break;
      default:
        throw new Error("Unsupported adjustment layer: " + typeKey);
    }

    return {
      _obj: "make",
      _target: [{ _ref: "adjustmentLayer" }],
      using: {
        _obj: "adjustmentLayer",
        name: layerName,
        type: typeObj
      }
    };
  }

  /* ---------------- Modal History Runner ---------------- */
  async function runModal(label, fn, opts) {
    var doc = ensureDoc();
    var useHistory = !(opts && opts.skipHistory);
    var result = null;
    await core.executeAsModal(
      async function (executionContext) {
        var hostControl = executionContext.hostControl;
        var suspId = null;
        if (useHistory) {
          suspId = await hostControl.suspendHistory({
            documentID: doc.id,
            name: label
          });
        }
        try {
          result = await fn(doc);
          if (suspId !== null) {
            await hostControl.resumeHistory(suspId, true);
          }
        } catch (err) {
          if (suspId !== null) {
            try { await hostControl.resumeHistory(suspId, false); } catch (e2) {}
          }
          throw err;
        }
      },
      { commandName: label }
    );
    return result;
  }

  /* ---------------- Public API ---------------- */
  var Engine = {
    MASK_LABELS: MASK_LABELS,

    getStatus: function () {
      if (!app.documents || app.documents.length === 0) {
        return { ok: true, hasDoc: false, hasSource: false };
      }
      var doc = app.activeDocument;
      var group = getPreviewGroup(doc);
      var hasSource = !!(group && findLayerByName(group, SOURCE_NAME));
      var st = hasSource ? (docStates[doc.id] || getDocState(doc)) : null;
      return {
        ok: true,
        hasDoc: true,
        docName: doc.name,
        bitDepth: getBitDepthNumber(doc),
        mode: getModeKey(doc),
        hasSource: hasSource,
        previewVisible: group ? !!group.visible : false,
        state: st ? Object.assign({}, st) : null
      };
    },

    captureSource: function () {
      return runModal("Lumi Mask: Capture Source", doCaptureSource);
    },

    previewMask: function (maskId, resetRefine) {
      return runModal("Lumi Mask: Preview " + maskId, async function (doc) {
        var group = getPreviewGroup(doc);
        var src = group ? findLayerByName(group, SOURCE_NAME) : null;
        if (!group || !src) {
          await doCaptureSource(doc);
          group = getPreviewGroup(doc);
          src = group ? findLayerByName(group, SOURCE_NAME) : null;
          if (!group || !src) throw new Error("Could not create luminance source.");
        }
        await setLayerVisible(group.id, true);
        await setLayerVisible(src.id, false);
        await computeMaskBaseLayer(group, src, maskId);

        var st = getDocState(doc);
        st.maskId = maskId;
        if (resetRefine) {
          st.inverted = false;
          st.blackPt = 0;
          st.gamma = 1.0;
          st.whitePt = 255;
          st.blurPx = 0;
        }
        await rebuildPreviewFromBase(doc, group, st);

        return {
          ok: true,
          message: "Previewing " + (MASK_LABELS[maskId] || maskId) + " (" + getBitDepthNumber(doc) + "-bit)",
          bitDepth: getBitDepthNumber(doc),
          maskId: maskId,
          state: Object.assign({}, st)
        };
      });
    },

    refineMask: function (opts) {
      return runModal("Lumi Mask: Refine", async function (doc) {
        var group = getPreviewGroup(doc);
        if (!group || !findLayerByName(group, BASE_NAME)) {
          throw new Error("Select a luminosity mask first.");
        }
        var st = getDocState(doc);
        if (opts.inverted !== undefined) st.inverted = !!opts.inverted;
        if (opts.blackPt !== undefined) st.blackPt = Number(opts.blackPt);
        if (opts.gamma !== undefined) st.gamma = Number(opts.gamma);
        if (opts.whitePt !== undefined) st.whitePt = Number(opts.whitePt);
        if (opts.blurPx !== undefined) st.blurPx = Number(opts.blurPx);
        if (opts.overlayMode !== undefined) st.overlayMode = String(opts.overlayMode);

        await setLayerVisible(group.id, true);
        await rebuildPreviewFromBase(doc, group, st);

        return {
          ok: true,
          message: "Updated " + (MASK_LABELS[st.maskId] || st.maskId) + (st.inverted ? " (Inverted)" : ""),
          state: Object.assign({}, st)
        };
      });
    },

    openNativeDialog: function (dialogType) {
      return runModal(
        "Lumi Mask: " + (dialogType === "curves" ? "Curves" : "Levels"),
        async function (doc) {
          var group = getPreviewGroup(doc);
          var preview = group ? findLayerByName(group, PREVIEW_NAME) : null;
          if (!group || !preview) {
            throw new Error("Select a luminosity mask first.");
          }
          var st = getDocState(doc);
          var overlay = findLayerByName(group, OVERLAY_NAME);
          if (overlay) await setLayerVisible(overlay.id, false);
          await setLayerVisible(group.id, true);
          await setLayerVisible(preview.id, true);
          await selectLayerById(preview.id);

          try {
            await bp(
              [{ _obj: dialogType === "curves" ? "curves" : "levels", _options: { dialogOptions: "display" } }],
              { synchronousExecution: false }
            );
          } catch (e) {
            // Cancelled by user
          }

          if (st.overlayMode === "red" && getModeKey(doc) === "rgb") {
            await createRedOverlayLayer(doc, group, preview);
            await setLayerVisible(preview.id, false);
          }

          return {
            ok: true,
            message: (dialogType === "curves" ? "Curves" : "Levels") + " finished",
            state: Object.assign({}, st)
          };
        },
        { skipHistory: true }
      );
    },

    togglePreview: function () {
      return runModal("Lumi Mask: Toggle Preview", async function (doc) {
        var group = getPreviewGroup(doc);
        if (!group) {
          return { ok: true, visible: false, message: "No active preview" };
        }
        var nextVis = !group.visible;
        await setLayerVisible(group.id, nextVis);
        return {
          ok: true,
          visible: nextVis,
          message: nextVis ? "Preview shown" : "Preview hidden (showing image)"
        };
      });
    },

    setOverlayMode: function (mode) {
      return runModal("Lumi Mask: Overlay View", async function (doc) {
        var st = getDocState(doc);
        st.overlayMode = mode === "red" ? "red" : "gray";
        var group = getPreviewGroup(doc);
        if (group && findLayerByName(group, PREVIEW_NAME)) {
          await setLayerVisible(group.id, true);
          await syncOverlayVisibility(doc, group, st);
        }
        return {
          ok: true,
          overlayMode: st.overlayMode,
          message: st.overlayMode === "red" ? "Red overlay (red = selected)" : "Grayscale mask view"
        };
      });
    },

    clearPreview: function () {
      return runModal("Lumi Mask: Clear Preview", async function (doc) {
        await removeChannelIfExists(TMP_CHANNEL_NAME);
        var group = getPreviewGroup(doc);
        if (group) await removeLayerById(group.id);
        await restoreTargetLayer(doc);
        delete docStates[doc.id];
        return { ok: true, message: "Preview cleared" };
      });
    },

    outputMask: function (actionKey, keepPreview, invertOutput) {
      return runModal("Lumi Mask: Output " + actionKey, async function (doc) {
        var group = getPreviewGroup(doc);
        var preview = group ? findLayerByName(group, PREVIEW_NAME) : null;
        if (!group || !preview) {
          throw new Error("Select a luminosity mask before outputting.");
        }

        var st = getDocState(doc);
        var shortId = (st.maskId || "LM") + (st.inverted ? "i" : "");
        var fullName = (MASK_LABELS[st.maskId] || "Lumi Mask") + (st.inverted ? " (Inv)" : "");

        var chName = actionKey === "channel" ? fullName : TMP_CHANNEL_NAME;
        await readLayerIntoAlphaChannel(doc, preview.id, PREVIEW_NAME, chName);

        if (actionKey === "channel") {
          if (invertOutput) {
            await bp([
              { _obj: "select", _target: [{ _ref: "channel", _name: chName }] },
              { _obj: "invert" }
            ]);
            await selectCompositeChannel(doc);
          }
          if (!keepPreview) {
            await removeLayerById(group.id);
            delete docStates[doc.id];
          } else {
            await setLayerVisible(group.id, false);
          }
          await restoreTargetLayer(doc);
          return {
            ok: true,
            cleared: !keepPreview,
            message: 'Saved channel "' + chName + '"'
          };
        }

        await bp([
          { _obj: "set", _target: [{ _ref: "channel", _property: "selection" }], to: { _ref: "channel", _name: chName } }
        ]);
        if (invertOutput) await bp([{ _obj: "inverse" }]);
        await removeChannelIfExists(chName);

        if (!keepPreview) {
          await removeLayerById(group.id);
          delete docStates[doc.id];
        } else {
          await setLayerVisible(group.id, false);
        }

        var target = await restoreTargetLayer(doc);

        if (actionKey === "selection") {
          return {
            ok: true,
            cleared: !keepPreview,
            message: "Loaded " + fullName + " as selection"
          };
        }

        if (actionKey === "applyMask") {
          if (!target || target.isBackgroundLayer) {
            await safeDeselect();
            throw new Error("Cannot apply mask to a locked Background layer. Unlock or duplicate it first.");
          }
          await removeLayerMaskIfPresent();
          await addMaskFromSelection();
          await safeDeselect();
          return {
            ok: true,
            cleared: !keepPreview,
            message: "Applied " + fullName + ' mask to "' + target.name + '"'
          };
        }

        if (actionKey === "dodgeBurn") {
          var dbName = "D&B — " + shortId;
          await bp([
            {
              _obj: "duplicate",
              _target: [{ _ref: "channel", _property: "selection" }],
              name: TMP_CHANNEL_NAME
            },
            {
              _obj: "make",
              _target: [{ _ref: "layer" }],
              using: { _obj: "layer", name: dbName, mode: { _enum: "blendMode", _value: "softLight" } }
            }
          ]);
          await selectAll();
          await fillActiveLayerRGB(doc, 128, 128, 128);
          await bp([
            {
              _obj: "set",
              _target: [{ _ref: "channel", _property: "selection" }],
              to: { _ref: "channel", _name: TMP_CHANNEL_NAME }
            }
          ]);
          await removeChannelIfExists(TMP_CHANNEL_NAME);
          await addMaskFromSelection();
          await safeDeselect();
          try {
            await bp([{ _obj: "select", _target: [{ _ref: "paintbrushTool" }] }]);
          } catch (e) {}
          return {
            ok: true,
            cleared: !keepPreview,
            message: "Created Dodge & Burn layer (" + shortId + ")"
          };
        }

        // Adjustment layer outputs
        var adjName = (ADJ_NAMES[actionKey] || actionKey) + " — " + shortId;
        if (actionKey === "solidColor") {
          try {
            await bp(
              [
                {
                  _obj: "make",
                  _target: [{ _ref: "contentLayer" }],
                  using: {
                    _obj: "contentLayer",
                    name: adjName,
                    type: { _obj: "solidColorLayer" }
                  },
                  _options: { dialogOptions: "display" }
                }
              ],
              { synchronousExecution: false }
            );
          } catch (e) {
            await safeDeselect();
            return { ok: true, cleared: !keepPreview, message: "Cancelled Solid Color" };
          }
        } else {
          await bp([makeAdjustmentDescriptor(actionKey, adjName)]);
        }
        await safeDeselect();

        return {
          ok: true,
          cleared: !keepPreview,
          message: "Created " + adjName
        };
      });
    },

    subscribeEvents: function (onChange) {
      if (action && action.addNotificationListener) {
        try {
          action.addNotificationListener(["select", "open", "close"], function (eventName) {
            if (eventName === "open" || eventName === "close" || eventName === "select") {
              onChange();
            }
          });
        } catch (e) {}
      }
    }
  };

  global.LumiMaskEngine = Engine;
})(window);
