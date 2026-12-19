(function () {
    const githubProfileUrl = 'https://github.com/Tensofermi';
    const themeStorageKey = 'site-theme';
    const scriptTag = document.querySelector('script[src*="js/script.js"]');
    const assetBaseUrl = scriptTag ? new URL('../images/', scriptTag.src).href : './images/';
    const images_bg = [
        new URL('header-bg0.webp', assetBaseUrl).href,
        new URL('header-bg1.webp', assetBaseUrl).href,
        new URL('header-bg2.webp', assetBaseUrl).href,
        new URL('header-bg3.webp', assetBaseUrl).href
    ];

    let fallbackTransitionTimer = null;

    function getStoredTheme() {
        try {
            const value = localStorage.getItem(themeStorageKey);
            return value === 'dark' || value === 'light' ? value : null;
        } catch (_) {
            return null;
        }
    }

    function getSystemTheme() {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
    }

    function getCurrentTheme() {
        return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    }

    function syncThemeButtons(theme) {
        const isDark = theme === 'dark';
        const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
        document.querySelectorAll('.theme-toggle').forEach((btn) => {
            btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
        });
    }

    function applyTheme(theme, persist) {
        const normalized = theme === 'dark' ? 'dark' : 'light';
        if (normalized === 'dark') {
            document.documentElement.dataset.theme = 'dark';
        } else {
            delete document.documentElement.dataset.theme;
        }

        if (persist) {
            try {
                localStorage.setItem(themeStorageKey, normalized);
            } catch (_) {}
        }

        syncThemeButtons(normalized);
        window.dispatchEvent(new CustomEvent('site-theme-change', { detail: { theme: normalized } }));
    }

    function toggleTheme() {
        const nextTheme = getCurrentTheme() === 'dark' ? 'light' : 'dark';
        const prefersReducedMotion =
            window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (!prefersReducedMotion && typeof document.startViewTransition === 'function') {
            document.startViewTransition(() => {
                applyTheme(nextTheme, true);
            });
            return;
        }

        if (!prefersReducedMotion) {
            document.documentElement.classList.add('theme-transitioning');
            if (fallbackTransitionTimer) {
                clearTimeout(fallbackTransitionTimer);
            }
            fallbackTransitionTimer = setTimeout(() => {
                document.documentElement.classList.remove('theme-transitioning');
                fallbackTransitionTimer = null;
            }, 440);
        }

        applyTheme(nextTheme, true);
    }

    function ensureThemeToggle() {
        const navList = document.querySelector('.navbar .nav-list');
        if (!navList) {
            return;
        }

        let toggleBtn = navList.querySelector('.theme-toggle');
        if (!toggleBtn) {
            const li = document.createElement('li');
            li.className = 'nav-actions';
            li.innerHTML =
                '<button class="theme-toggle" type="button" aria-label="Switch to dark mode" title="Switch to dark mode" aria-pressed="false">' +
                '<svg class="theme-icon icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<circle cx="12" cy="12" r="4.2"></circle>' +
                '<path d="M12 2.4v2.2M12 19.4v2.2M4.93 4.93l1.56 1.56M17.51 17.51l1.56 1.56M2.4 12h2.2M19.4 12h2.2M4.93 19.07l1.56-1.56M17.51 6.49l1.56-1.56"></path>' +
                '</svg>' +
                '<svg class="theme-icon icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M20.4 14.6A8.5 8.5 0 0 1 9.4 3.6a8.5 8.5 0 1 0 11 11Z"></path>' +
                '</svg>' +
                '</button>';
            navList.appendChild(li);
            toggleBtn = li.querySelector('.theme-toggle');
        }

        toggleBtn.addEventListener('click', toggleTheme);
        const initialTheme = getStoredTheme() || getSystemTheme();
        applyTheme(initialTheme, false);
    }

    function bindThemeListeners() {
        if (window.matchMedia) {
            const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
            const handleMediaChange = (event) => {
                if (!getStoredTheme()) {
                    applyTheme(event.matches ? 'dark' : 'light', false);
                }
            };
            if (typeof mediaQuery.addEventListener === 'function') {
                mediaQuery.addEventListener('change', handleMediaChange);
            } else if (typeof mediaQuery.addListener === 'function') {
                mediaQuery.addListener(handleMediaChange);
            }
        }

        window.addEventListener('storage', (event) => {
            if (event.key === themeStorageKey) {
                const next = event.newValue === 'dark' || event.newValue === 'light'
                    ? event.newValue
                    : getSystemTheme();
                applyTheme(next, false);
            }
        });
    }

    function syncNavOffset() {
        const navbar = document.querySelector('.navbar');
        if (!navbar) {
            return;
        }
        const h = Math.ceil(navbar.getBoundingClientRect().height);
        if (h > 0) {
            document.documentElement.style.setProperty('--nav-height', `${h}px`);
        }
    }

    function linkLogoAvatars() {
        document.querySelectorAll('.logo > img').forEach((avatar) => {
            const link = document.createElement('a');
            link.className = 'logo-avatar-link';
            link.href = githubProfileUrl;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.setAttribute('aria-label', 'Open Tensofermi GitHub profile');

            avatar.alt = avatar.alt && avatar.alt !== 'Logo' ? avatar.alt : 'Tensofermi avatar';
            avatar.parentNode.insertBefore(link, avatar);
            link.appendChild(avatar);
        });
    }

    let currentImageIndex = typeof page_index === 'number' ? page_index : 0;

    const headerBg = document.querySelector('.header-bg');
    const prevBtn = document.getElementById('prev-btn');
    const nextBtn = document.getElementById('next-btn');

    function updateBackgroundImage() {
        if (!headerBg) {
            return;
        }

        headerBg.style.backgroundImage = `url('${images_bg[currentImageIndex]}')`;
    }

    function warmCarouselImages() {
        const preloadRest = () => {
            images_bg.forEach((src, idx) => {
                if (idx !== currentImageIndex) {
                    const img = new Image();
                    img.decoding = 'async';
                    img.src = src;
                }
            });
        };

        if (typeof window.requestIdleCallback === 'function') {
            window.requestIdleCallback(preloadRest, { timeout: 2000 });
        } else {
            window.addEventListener('load', () => setTimeout(preloadRest, 300), { once: true });
        }
    }

    if (prevBtn) {
        prevBtn.addEventListener('click', () => {
            currentImageIndex = currentImageIndex === 0 ? images_bg.length - 1 : currentImageIndex - 1;
            updateBackgroundImage();
        });
    }

    if (nextBtn) {
        nextBtn.addEventListener('click', () => {
            currentImageIndex = currentImageIndex === images_bg.length - 1 ? 0 : currentImageIndex + 1;
            updateBackgroundImage();
        });
    }

    linkLogoAvatars();
    ensureThemeToggle();
    bindThemeListeners();
    syncNavOffset();
    updateBackgroundImage();
    warmCarouselImages();
    window.addEventListener('resize', syncNavOffset);
})();

(function () {
    // 浏览器不会播放鼠标指针里的 GIF 动画，只显示第一帧。
    // 所以在鼠标设备上用一张跟随鼠标的 GIF 图片代替系统指针；触屏和“减少动态效果”下保持原样。
    const matches = (query) => window.matchMedia && window.matchMedia(query).matches;
    if (!matches('(hover: hover) and (pointer: fine)') || matches('(prefers-reduced-motion: reduce)')) {
        return;
    }

    const scriptTag = document.querySelector('script[src*="js/script.js"]');
    const cursorSrc = scriptTag
        ? new URL('../images/cursor/custom-cursor-default.gif', scriptTag.src).href
        : 'images/cursor/custom-cursor-default.gif';
    const clickable = 'a[href], button, [role="button"], label, summary, select, input[type="checkbox"], input[type="radio"], input[type="range"], input[type="color"], input[type="submit"], input[type="button"]';
    const textField = 'input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="password"], input[type="number"], textarea, [contenteditable="true"]';

    const cursor = new Image();
    cursor.className = 'gif-cursor is-out';
    cursor.alt = '';
    cursor.setAttribute('aria-hidden', 'true');
    cursor.decoding = 'async';

    let x = 0;
    let y = 0;
    let queued = false;

    function draw() {
        queued = false;
        cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }

    function onMove(event) {
        if (event.pointerType && event.pointerType !== 'mouse') {
            return;
        }
        x = event.clientX;
        y = event.clientY;
        const target = event.target instanceof Element ? event.target : null;
        cursor.classList.toggle('is-text', Boolean(target && target.closest(textField)));
        cursor.classList.toggle('is-link', Boolean(target && target.closest(clickable)));
        cursor.classList.remove('is-out');
        if (!queued) {
            queued = true;
            requestAnimationFrame(draw);
        }
    }

    cursor.addEventListener('load', () => {
        document.body.appendChild(cursor);
        document.documentElement.classList.add('has-gif-cursor');
        document.addEventListener('pointermove', onMove, { passive: true });
        document.addEventListener('pointerdown', () => cursor.classList.add('is-down'));
        document.addEventListener('pointerup', () => cursor.classList.remove('is-down'));
        document.documentElement.addEventListener('mouseleave', () => cursor.classList.add('is-out'));
        window.addEventListener('blur', () => cursor.classList.add('is-out'));
    }, { once: true });
    cursor.src = cursorSrc;
})();
