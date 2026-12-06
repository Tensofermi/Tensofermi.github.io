(function () {
  try {
    var t = localStorage.getItem('site-theme');
    var d = t
      ? t === 'dark'
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (d) document.documentElement.dataset.theme = 'dark';
  } catch (e) {}
})();
