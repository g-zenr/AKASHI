try {
  var t = localStorage.getItem('akashi-theme');
  var dark = t === 'dark' || (!t && true) || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.classList.add('dark');
} catch (e) { document.documentElement.classList.add('dark'); }
