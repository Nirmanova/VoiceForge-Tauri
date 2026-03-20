(function () {
  const pill = document.getElementById("pill");
  const iconRecording = document.getElementById("iconRecording");
  const iconProcessing = document.getElementById("iconProcessing");
  const iconDone = document.getElementById("iconDone");
  const iconError = document.getElementById("iconError");
  const iconInfo = document.getElementById("iconInfo");
  const statusText = document.getElementById("statusText");
  const subText = document.getElementById("subText");
  const durationEl = document.getElementById("duration");
  const closeBtn = document.getElementById("closeBtn");

  let hideTimeout = null;
  const DONE_HIDE_MS = 1800;
  const ERROR_HIDE_MS = 4000;
  const INFO_HIDE_MS = 1500;

  function setState(name) {
    pill.className = "pill " + (name || "");
    iconRecording.classList.toggle("active", name === "recording");
    iconProcessing.classList.toggle("active", name === "processing" || name === "transcribing");
    iconDone.classList.toggle("active", name === "done");
    iconError.classList.toggle("active", name === "error");
    iconInfo.classList.toggle("active", name === "info");
    var waveform = document.getElementById("waveform");
    if (waveform) waveform.style.display = name === "recording" ? "" : "none";
  }

  function formatDuration(ms) {
    if (ms == null || ms <= 0) return "";
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m + ":" + (sec < 10 ? "0" : "") + sec;
  }

  function scheduleHide(ms) {
    if (hideTimeout) clearTimeout(hideTimeout);
    hideTimeout = setTimeout(function () {
      hideTimeout = null;
      if (window.pillAPI && window.pillAPI.closeRequested) {
        window.pillAPI.closeRequested();
      }
    }, ms);
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", function () {
      if (window.pillAPI && window.pillAPI.closeRequested) {
        window.pillAPI.closeRequested();
      }
    });
  }

  if (window.pillAPI) {
    window.pillAPI.onShow(function () {
      setState("");
      statusText.textContent = "Ready";
      subText.textContent = "";
      durationEl.textContent = "";
      if (hideTimeout) {
        clearTimeout(hideTimeout);
        hideTimeout = null;
      }
    });

    window.pillAPI.onState(function (payload) {
      if (!payload || !payload.state) return;
      const s = payload.state;
      if (s === "recording") {
        setState("recording");
        statusText.textContent = "Recording...";
        subText.textContent = "";
        if (!window.durationInterval) {
          durationEl.textContent = formatDuration(payload.duration || 0);
          var start = Date.now();
          window.durationInterval = setInterval(function () {
            durationEl.textContent = formatDuration(Date.now() - start);
          }, 100);
        }
        // Live waveform bars driven by real audio level
        if (payload.level != null) {
          var level = Math.max(0.08, Math.min(1, payload.level));
          var spans = document.querySelectorAll(".waveform span");
          var multipliers = [0.55, 0.85, 1.0, 0.90, 0.95, 0.65];
          spans.forEach(function (span, i) {
            var h = Math.round(6 + level * multipliers[i] * 10);
            span.style.setProperty("height", h + "px", "important");
            span.style.transform = "none";
          });
        }
      } else if (s === "processing") {
        if (window.durationInterval) {
          clearInterval(window.durationInterval);
          window.durationInterval = null;
        }
        setState("processing");
        statusText.textContent = payload.step || "Processing...";
        subText.textContent = "";
        durationEl.textContent = "";
      } else if (s === "transcribing") {
        if (window.durationInterval) {
          clearInterval(window.durationInterval);
          window.durationInterval = null;
        }
        setState("transcribing");
        statusText.textContent = payload.step || "Transcribing...";
        subText.textContent = "";
        durationEl.textContent = "";
      } else if (s === "done") {
        if (window.durationInterval) {
          clearInterval(window.durationInterval);
          window.durationInterval = null;
        }
        setState("done");
        var text = payload.text || "";
        if (text.length > 40) text = text.slice(0, 40) + "...";
        statusText.textContent = text || "Done";
        subText.textContent = "";
        durationEl.textContent = "";
        scheduleHide(DONE_HIDE_MS);
      } else if (s === "error") {
        if (window.durationInterval) {
          clearInterval(window.durationInterval);
          window.durationInterval = null;
        }
        setState("error");
        statusText.textContent = "Error";
        subText.textContent = payload.message || "Something went wrong";
        durationEl.textContent = "";
        scheduleHide(ERROR_HIDE_MS);
      } else if (s === "info") {
        if (window.durationInterval) {
          clearInterval(window.durationInterval);
          window.durationInterval = null;
        }
        setState("info");
        statusText.textContent = payload.text || "";
        subText.textContent = "";
        durationEl.textContent = "";
        scheduleHide(INFO_HIDE_MS);
      }
    });

    window.pillAPI.onHideRequest(function () {
      pill.classList.add("hiding");
      if (hideTimeout) clearTimeout(hideTimeout);
      hideTimeout = null;
    });
  }
})();
