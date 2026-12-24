// Apply the saved palette before the bundle paints. CSS follows the OS otherwise.
try {
  const theme = localStorage.getItem('leerycs.theme')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch { /* The default palette works without storage. */ }
