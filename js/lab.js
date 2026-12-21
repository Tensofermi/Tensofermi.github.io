// Theme toggle for /featured demo pages. Shares the "site-theme" key with the main site,
// and fires the same "site-theme-change" event so canvases can redraw in the new colors.
(function () {
    const KEY = 'site-theme';
    const root = document.documentElement;

    const zh = /^zh/i.test(root.lang || '');
    function label(isDark) {
        if (zh) return isDark ? '切换到浅色模式' : '切换到深色模式';
        return isDark ? 'Switch to light mode' : 'Switch to dark mode';
    }

    function apply(theme) {
        const isDark = theme === 'dark';
        if (isDark) root.dataset.theme = 'dark';
        else delete root.dataset.theme;
        try { localStorage.setItem(KEY, isDark ? 'dark' : 'light'); } catch (e) {}
        document.querySelectorAll('.lab-theme').forEach((btn) => {
            btn.setAttribute('aria-label', label(isDark));
            btn.setAttribute('title', label(isDark));
        });
        window.dispatchEvent(new CustomEvent('site-theme-change', { detail: { theme: isDark ? 'dark' : 'light' } }));
    }

    document.querySelectorAll('.lab-theme').forEach((btn) => {
        const isDark = root.dataset.theme === 'dark';
        btn.setAttribute('aria-label', label(isDark));
        btn.setAttribute('title', label(isDark));
        btn.addEventListener('click', () => apply(root.dataset.theme === 'dark' ? 'light' : 'dark'));
    });
})();
