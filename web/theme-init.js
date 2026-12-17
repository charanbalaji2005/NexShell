// Runs before first paint. External because the CSP forbids inline scripts.
(function () {
  var p = {};
  try { p = JSON.parse(localStorage.getItem("nx.prefs") || "{}"); } catch (e) {}
  var t = p.theme || "system";
  if (t === "system") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  var d = document.documentElement;
  d.dataset.theme = t;
  if (p.reduceTransparency) d.dataset.solid = "";
  if (p.reduceMotion) d.dataset.still = "";
})();
