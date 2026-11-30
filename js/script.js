(function () {
    const githubProfileUrl = 'https://github.com/Tensofermi';
    const scriptTag = document.querySelector('script[src*="js/script.js"]');
    const assetBaseUrl = scriptTag ? new URL('../images/', scriptTag.src).href : './images/';
    const images_bg = [
        new URL('header-bg0.webp', assetBaseUrl).href,
        new URL('header-bg1.webp', assetBaseUrl).href,
        new URL('header-bg2.webp', assetBaseUrl).href,
        new URL('header-bg3.webp', assetBaseUrl).href
    ];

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

    function highlightActiveNav() {
        const navItems = document.querySelectorAll('.nav-links .nav_item');
        if (!navItems.length) {
            return;
        }
        const alreadyActive = document.querySelector('.nav-links .nav_item.active, .nav-links .nav_item[aria-current="page"]');
        if (alreadyActive) {
            alreadyActive.classList.add('active');
            alreadyActive.setAttribute('aria-current', 'page');
            return;
        }
        const idx = typeof page_index === 'number' ? page_index : 0;
        if (navItems[idx]) {
            navItems[idx].classList.add('active');
            navItems[idx].setAttribute('aria-current', 'page');
        }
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
    highlightActiveNav();
    syncNavOffset();
    updateBackgroundImage();
    window.addEventListener('resize', syncNavOffset);
})();
