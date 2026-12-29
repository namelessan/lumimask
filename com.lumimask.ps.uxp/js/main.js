/* Lumi Mask — Native UXP Panel Controller */
(function () {
  "use strict";

  var Engine = window.LumiMaskEngine;
  var MASK_LABELS = Engine.MASK_LABELS;

  var state = {
    busy: false,
    hasSource: false,
    maskId: null,
    inverted: false,
    overlayMode: "gray",
    previewVisible: false,
    lastStatus: "Ready — click LUMINOSITY or any mask",
    lastStatusType: ""
  };

  var elSourceDot = document.getElementById("sourceDot");
  var elBitBadge = document.getElementById("bitBadge");
  var elBtnSource = document.getElementById("btnSource");
  var elSourceSub = document.getElementById("sourceSub");
  var elActiveMaskLabel = document.getElementById("activeMaskLabel");
  var elBtnTogglePreview = document.getElementById("btnTogglePreview");
  var elBtnClearPreview = document.getElementById("btnClearPreview");
  var elBtnInvert = document.getElementById("btnInvert");
  var elBtnOverlay = document.getElementById("btnOverlay");
  var elBtnDlgLevels = document.getElementById("btnDlgLevels");
  var elBtnDlgCurves = document.getElementById("btnDlgCurves");
  var elRefineToggle = document.getElementById("refineToggle");
  var elRefineCaret = document.getElementById("refineCaret");
  var elRefineBody = document.getElementById("refineBody");
  var elBtnResetRefine = document.getElementById("btnResetRefine");
  var elSlBlack = document.getElementById("slBlack");
  var elSlGamma = document.getElementById("slGamma");
  var elSlWhite = document.getElementById("slWhite");
  var elSlBlur = document.getElementById("slBlur");
  var elValBlack = document.getElementById("valBlack");
  var elValGamma = document.getElementById("valGamma");
  var elValWhite = document.getElementById("valWhite");
  var elValBlur = document.getElementById("valBlur");
  var elChkKeepPreview = document.getElementById("chkKeepPreview");
  var elChkInvertOut = document.getElementById("chkInvertOut");
  var elStatusBar = document.getElementById("statusBar");
  var elStatusText = document.getElementById("statusText");

  var maskButtons = document.querySelectorAll(".mask-btn");
  var outputButtons = document.querySelectorAll("[data-output]");

  /* ---------------- Helpers (UXP-safe classList) ---------------- */
  function setClass(el, cls, on) {
    if (!el) return;
    if (on) el.classList.add(cls);
    else el.classList.remove(cls);
  }

  /* ---------------- Theme Sync (UXP document.theme) ---------------- */
  function applyTheme(theme) {
    var t = String(theme || "").toLowerCase();
    var isLight = (t === "light" || t === "lightest");
    setClass(document.body, "theme-light", isLight);
    setClass(document.body, "theme-dark", !isLight);
  }

  function initTheme() {
    try {
      if (document.theme && typeof document.theme.getCurrent === "function") {
        applyTheme(document.theme.getCurrent());
        if (typeof document.theme.onUpdated === "object" && document.theme.onUpdated.addListener) {
          document.theme.onUpdated.addListener(applyTheme);
        } else if (typeof document.theme.onUpdated === "function") {
          document.theme.onUpdated(applyTheme);
        }
      }
    } catch (e) {}
  }

  /* ---------------- UI Helpers ---------------- */
  function setStatus(msg, type, transient) {
    elStatusText.textContent = msg;
    elStatusBar.className = "status-bar" + (type ? " is-" + type : "");
    if (!transient) {
      state.lastStatus = msg;
      state.lastStatusType = type || "";
    }
  }

  function setBusy(isBusy, label) {
    state.busy = isBusy;
    setClass(document.body, "is-busy", isBusy);
    if (isBusy && label) setStatus(label, "busy", true);
  }

  function updateSliderLabels() {
    elValBlack.textContent = elSlBlack.value;
    elValGamma.textContent = Number(elSlGamma.value).toFixed(2);
    elValWhite.textContent = elSlWhite.value;
    elValBlur.textContent = elSlBlur.value + "px";
  }

  function resetSliderDOM() {
    elSlBlack.value = "0";
    elSlGamma.value = "1.00";
    elSlWhite.value = "255";
    elSlBlur.value = "0";
    updateSliderLabels();
  }

  function renderUI() {
    setClass(elSourceDot, "is-ready", state.hasSource);
    setClass(elBtnSource, "has-source", state.hasSource);
    elSourceSub.textContent = state.hasSource
      ? "Source ready — click to refresh"
      : "Click to capture image luminance";

    elActiveMaskLabel.textContent = state.maskId
      ? (MASK_LABELS[state.maskId] || state.maskId) + (state.inverted ? " (Inv)" : "")
      : "None";

    for (var i = 0; i < maskButtons.length; i++) {
      var btn = maskButtons[i];
      setClass(btn, "is-active", btn.getAttribute("data-mask") === state.maskId);
    }

    setClass(elBtnInvert, "is-active", state.inverted);
    setClass(elBtnOverlay, "is-red", state.overlayMode === "red");
    elBtnOverlay.textContent = state.overlayMode === "red" ? "Red View" : "Overlay";
    setClass(elBtnTogglePreview, "is-off", !state.hasSource || !state.previewVisible);
    setClass(elBtnClearPreview, "is-off", !state.hasSource);
  }

  var syncTimer = null;
  function scheduleSyncFromHost() {
    if (state.busy) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      syncTimer = null;
      if (!state.busy) syncFromHost();
    }, 150);
  }

  function syncFromHost() {
    if (state.busy) return;
    try {
      var res = Engine.getStatus();
      if (!res || !res.ok) return;
      if (!res.hasDoc) {
        elBitBadge.textContent = "—";
        state.hasSource = false;
        state.maskId = null;
        state.previewVisible = false;
        renderUI();
        return;
      }
      elBitBadge.textContent = res.bitDepth + "-bit";
      state.hasSource = !!res.hasSource;
      state.previewVisible = !!res.previewVisible;
      if (res.state) {
        state.maskId = res.state.maskId || null;
        state.inverted = !!res.state.inverted;
        state.overlayMode = res.state.overlayMode || "gray";
        elSlBlack.value = String(res.state.blackPt || 0);
        elSlGamma.value = String(res.state.gamma || 1.0);
        elSlWhite.value = String(res.state.whitePt || 255);
        elSlBlur.value = String(res.state.blurPx || 0);
        updateSliderLabels();
      } else {
        state.maskId = null;
        state.inverted = false;
        resetSliderDOM();
      }
      renderUI();
    } catch (e) {}
  }

  async function runAction(busyMsg, promiseFactory, onSuccess) {
    if (state.busy) return;
    setBusy(true, busyMsg);
    try {
      var res = await promiseFactory();
      setBusy(false);
      if (res && typeof onSuccess === "function") onSuccess(res);
      if (res && res.message) {
        setStatus(res.message, "ok");
      } else {
        setStatus(state.lastStatus, state.lastStatusType);
      }
    } catch (err) {
      setBusy(false);
      setStatus((err && err.message) ? err.message : String(err), "error");
    }
  }

  /* ---------------- Event Binding ---------------- */
  elBtnSource.addEventListener("click", function () {
    runAction("Capturing luminance source…", function () {
      return Engine.captureSource();
    }, function (res) {
      state.hasSource = true;
      state.maskId = null;
      state.inverted = false;
      state.previewVisible = true;
      if (res.bitDepth) elBitBadge.textContent = res.bitDepth + "-bit";
      resetSliderDOM();
      renderUI();
    });
  });

  for (var i = 0; i < maskButtons.length; i++) {
    (function (btn) {
      btn.addEventListener("click", function (ev) {
        var id = btn.getAttribute("data-mask");
        var resetRefine = !ev.shiftKey;
        runAction("Computing " + (MASK_LABELS[id] || id) + "…", function () {
          return Engine.previewMask(id, resetRefine);
        }, function (res) {
          state.hasSource = true;
          state.maskId = id;
          state.previewVisible = true;
          if (res.bitDepth) elBitBadge.textContent = res.bitDepth + "-bit";
          if (res.state) {
            state.inverted = !!res.state.inverted;
            state.overlayMode = res.state.overlayMode || "gray";
            elSlBlack.value = String(res.state.blackPt || 0);
            elSlGamma.value = String(res.state.gamma || 1.0);
            elSlWhite.value = String(res.state.whitePt || 255);
            elSlBlur.value = String(res.state.blurPx || 0);
            updateSliderLabels();
          }
          renderUI();
        });
      });
    })(maskButtons[i]);
  }

  elBtnInvert.addEventListener("click", function () {
    var nextInv = !state.inverted;
    runAction("Inverting mask…", function () {
      return Engine.refineMask({ inverted: nextInv });
    }, function () {
      state.inverted = nextInv;
      state.previewVisible = true;
      renderUI();
    });
  });

  elBtnOverlay.addEventListener("click", function () {
    var nextMode = state.overlayMode === "red" ? "gray" : "red";
    runAction("Switching view…", function () {
      return Engine.setOverlayMode(nextMode);
    }, function (res) {
      state.overlayMode = res.overlayMode || nextMode;
      if (state.hasSource) state.previewVisible = true;
      renderUI();
    });
  });

  elBtnDlgLevels.addEventListener("click", function () {
    runAction("Opening Levels…", function () {
      return Engine.openNativeDialog("levels");
    });
  });

  elBtnDlgCurves.addEventListener("click", function () {
    runAction("Opening Curves…", function () {
      return Engine.openNativeDialog("curves");
    });
  });

  elBtnTogglePreview.addEventListener("click", function () {
    runAction("Toggling preview…", function () {
      return Engine.togglePreview();
    }, function (res) {
      state.previewVisible = !!res.visible;
      renderUI();
    });
  });

  elBtnClearPreview.addEventListener("click", function () {
    runAction("Clearing preview…", function () {
      return Engine.clearPreview();
    }, function () {
      state.hasSource = false;
      state.maskId = null;
      state.inverted = false;
      state.previewVisible = false;
      resetSliderDOM();
      renderUI();
    });
  });

  // Refine collapsible toggle
  elRefineToggle.addEventListener("click", function (ev) {
    if (ev.target === elBtnResetRefine) return;
    var collapsed = elRefineBody.classList.toggle("is-collapsed");
    elRefineCaret.textContent = collapsed ? "▸" : "▾";
  });

  function pushRefinement() {
    var b = Number(elSlBlack.value);
    var w = Number(elSlWhite.value);
    if (b >= w - 2) {
      w = Math.min(255, b + 2);
      elSlWhite.value = String(w);
      updateSliderLabels();
    }
    if (!state.maskId) return;
    runAction("Refining mask…", function () {
      return Engine.refineMask({
        blackPt: b,
        gamma: Number(elSlGamma.value),
        whitePt: w,
        blurPx: Number(elSlBlur.value)
      });
    });
  }

  var sliders = [elSlBlack, elSlGamma, elSlWhite, elSlBlur];
  for (var s = 0; s < sliders.length; s++) {
    sliders[s].addEventListener("input", updateSliderLabels);
    sliders[s].addEventListener("change", pushRefinement);
  }

  elBtnResetRefine.addEventListener("click", function (ev) {
    ev.stopPropagation();
    resetSliderDOM();
    if (!state.maskId) return;
    runAction("Resetting refinements…", function () {
      return Engine.refineMask({
        inverted: false,
        blackPt: 0,
        gamma: 1.0,
        whitePt: 255,
        blurPx: 0
      });
    }, function () {
      state.inverted = false;
      renderUI();
    });
  });

  // Output buttons
  for (var o = 0; o < outputButtons.length; o++) {
    (function (btn) {
      btn.addEventListener("click", function () {
        var actionKey = btn.getAttribute("data-output");
        var keep = !!elChkKeepPreview.checked;
        var invOut = !!elChkInvertOut.checked;
        runAction("Applying output…", function () {
          return Engine.outputMask(actionKey, keep, invOut);
        }, function (res) {
          if (res.cleared) {
            state.hasSource = false;
            state.maskId = null;
            state.inverted = false;
            state.previewVisible = false;
            resetSliderDOM();
          } else {
            state.previewVisible = false;
          }
          renderUI();
        });
      });
    })(outputButtons[o]);
  }

  // Hover help text
  var helpEls = document.querySelectorAll("[data-help]");
  for (var h = 0; h < helpEls.length; h++) {
    (function (el) {
      el.addEventListener("mouseenter", function () {
        if (!state.busy) setStatus(el.getAttribute("data-help"), "help", true);
      });
      el.addEventListener("mouseleave", function () {
        if (!state.busy) setStatus(state.lastStatus, state.lastStatusType, true);
      });
    })(helpEls[h]);
  }

  // Init
  initTheme();
  updateSliderLabels();
  renderUI();
  syncFromHost();
  Engine.subscribeEvents(scheduleSyncFromHost);
})();

