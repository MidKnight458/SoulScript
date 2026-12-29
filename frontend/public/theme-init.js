/* Synchronously apply stored color-scheme preference before first paint (zero FOUC, strict CSP safe). */
(function () {
  try {
    var stored = localStorage.getItem('soulscript-color-scheme');
    if (stored === 'light' || stored === 'dark') {
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute('content', stored);
    }
  } catch (_err) {
    /* Storage unavailable — fall back cleanly to system preference */
  }
})();
