(function () {
  try {
    var parent = window.parent;
    if (parent && parent !== window && typeof parent.__ooBootstrapEditorFrame === 'function') {
      parent.__ooBootstrapEditorFrame(window);
    }
  } catch (_error) {
    // Cross-origin host: skip host-side frame bootstrap.
  }
})();
