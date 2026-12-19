// Colour maths shared by the Color Lab pages: sRGB, HSL, HSV, OKLab/OKLCH, gamut mapping,
// WCAG 2 contrast, colour-vision-deficiency simulation and nearest CSS named colour.
(() => {
    'use strict';
    const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

    const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const toGam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

    function hexToRgb(hex) {
        let h = String(hex).trim().replace(/^#/, '');
        if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
        if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return null;
        return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    }
    const hex2 = (x) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0');
    const rgbToHex = (rgb) => `#${rgb.map(hex2).join('')}`.toUpperCase();

    function rgbToHsl([r, g, b]) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const l = (max + min) / 2;
        const d = max - min;
        if (!d) return [0, 0, l];
        const s = d / (1 - Math.abs(2 * l - 1));
        let h;
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        return [(h * 60 + 360) % 360, s, l];
    }
    function hslToRgb([h, s, l]) {
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m = l - c / 2;
        const k = Math.floor(((h % 360) + 360) % 360 / 60);
        const t = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k];
        return t.map((v) => v + m);
    }
    function rgbToHsv([r, g, b]) {
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        const [h] = rgbToHsl([r, g, b]);
        return [h, max ? d / max : 0, max];
    }

    // OKLab (Björn Ottosson, 2020)
    function rgbToOklab(rgb) {
        const [r, g, b] = rgb.map(toLin);
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        return [
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        ];
    }
    function oklabToLinear([L, a, b]) {
        const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
        const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
        const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
        return [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ];
    }
    const oklabToRgb = (lab) => oklabToLinear(lab).map((c) => toGam(clamp(c)));
    function rgbToOklch(rgb) {
        const [L, a, b] = rgbToOklab(rgb);
        const C = Math.hypot(a, b);
        const H = C < 1e-4 ? 0 : (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
        return [L, C, H];
    }
    const lchToLab = ([L, C, H]) => [L, C * Math.cos(H * Math.PI / 180), C * Math.sin(H * Math.PI / 180)];
    function inGamut(lch, eps = 1e-4) {
        return oklabToLinear(lchToLab(lch)).every((c) => c >= -eps && c <= 1 + eps);
    }
    // keep L and H, reduce C until the colour fits in sRGB
    function oklchToRgb(lch) {
        let [L, C, H] = lch;
        L = clamp(L);
        if (!inGamut([L, C, H])) {
            let lo = 0;
            let hi = C;
            for (let i = 0; i < 24; i += 1) {
                const mid = (lo + hi) / 2;
                if (inGamut([L, mid, H])) lo = mid; else hi = mid;
            }
            C = lo;
        }
        return oklabToRgb(lchToLab([L, C, H]));
    }
    function maxChroma(L, H) {
        if (L <= 0 || L >= 1) return 0;
        let lo = 0;
        let hi = 0.4;
        for (let i = 0; i < 20; i += 1) {
            const mid = (lo + hi) / 2;
            if (inGamut([L, mid, H], 1e-7)) lo = mid; else hi = mid;
        }
        return lo;
    }
    const deltaE = (p, q) => {
        const a = rgbToOklab(p);
        const b = rgbToOklab(q);
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };

    // WCAG 2.x
    const luminance = (rgb) => {
        const [r, g, b] = rgb.map(toLin);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    function contrast(a, b) {
        const la = luminance(a);
        const lb = luminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }
    function grade(ratio) {
        if (ratio >= 7) return 'AAA';
        if (ratio >= 4.5) return 'AA';
        if (ratio >= 3) return 'AA large';
        return 'Fail';
    }
    const bestText = (bg) => (contrast(bg, [1, 1, 1]) >= contrast(bg, [0, 0, 0]) ? [1, 1, 1] : [0, 0, 0]);

    // Colour-vision deficiency, Machado, Oliveira & Fernandes (2009), severity 1, in linear RGB
    const CVD = {
        protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
        deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
        tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
    };
    function simulate(rgb, type) {
        const lin = rgb.map(toLin);
        if (type === 'achromatopsia') {
            const y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
            return [y, y, y].map(toGam);
        }
        const M = CVD[type];
        if (!M) return rgb.slice();
        return [0, 1, 2].map((i) => toGam(clamp(M[3 * i] * lin[0] + M[3 * i + 1] * lin[1] + M[3 * i + 2] * lin[2])));
    }

    const NAMES = {aliceblue:'f0f8ff',antiquewhite:'faebd7',aqua:'00ffff',aquamarine:'7fffd4',azure:'f0ffff',beige:'f5f5dc',bisque:'ffe4c4',black:'000000',blanchedalmond:'ffebcd',blue:'0000ff',blueviolet:'8a2be2',brown:'a52a2a',burlywood:'deb887',cadetblue:'5f9ea0',chartreuse:'7fff00',chocolate:'d2691e',coral:'ff7f50',cornflowerblue:'6495ed',cornsilk:'fff8dc',crimson:'dc143c',cyan:'00ffff',darkblue:'00008b',darkcyan:'008b8b',darkgoldenrod:'b8860b',darkgray:'a9a9a9',darkgreen:'006400',darkkhaki:'bdb76b',darkmagenta:'8b008b',darkolivegreen:'556b2f',darkorange:'ff8c00',darkorchid:'9932cc',darkred:'8b0000',darksalmon:'e9967a',darkseagreen:'8fbc8f',darkslateblue:'483d8b',darkslategray:'2f4f4f',darkturquoise:'00ced1',darkviolet:'9400d3',deeppink:'ff1493',deepskyblue:'00bfff',dimgray:'696969',dodgerblue:'1e90ff',firebrick:'b22222',floralwhite:'fffaf0',forestgreen:'228b22',fuchsia:'ff00ff',gainsboro:'dcdcdc',ghostwhite:'f8f8ff',gold:'ffd700',goldenrod:'daa520',gray:'808080',green:'008000',greenyellow:'adff2f',honeydew:'f0fff0',hotpink:'ff69b4',indianred:'cd5c5c',indigo:'4b0082',ivory:'fffff0',khaki:'f0e68c',lavender:'e6e6fa',lavenderblush:'fff0f5',lawngreen:'7cfc00',lemonchiffon:'fffacd',lightblue:'add8e6',lightcoral:'f08080',lightcyan:'e0ffff',lightgoldenrodyellow:'fafad2',lightgray:'d3d3d3',lightgreen:'90ee90',lightpink:'ffb6c1',lightsalmon:'ffa07a',lightseagreen:'20b2aa',lightskyblue:'87cefa',lightslategray:'778899',lightsteelblue:'b0c4de',lightyellow:'ffffe0',lime:'00ff00',limegreen:'32cd32',linen:'faf0e6',magenta:'ff00ff',maroon:'800000',mediumaquamarine:'66cdaa',mediumblue:'0000cd',mediumorchid:'ba55d3',mediumpurple:'9370db',mediumseagreen:'3cb371',mediumslateblue:'7b68ee',mediumspringgreen:'00fa9a',mediumturquoise:'48d1cc',mediumvioletred:'c71585',midnightblue:'191970',mintcream:'f5fffa',mistyrose:'ffe4e1',moccasin:'ffe4b5',navajowhite:'ffdead',navy:'000080',oldlace:'fdf5e6',olive:'808000',olivedrab:'6b8e23',orange:'ffa500',orangered:'ff4500',orchid:'da70d6',palegoldenrod:'eee8aa',palegreen:'98fb98',paleturquoise:'afeeee',palevioletred:'db7093',papayawhip:'ffefd5',peachpuff:'ffdab9',peru:'cd853f',pink:'ffc0cb',plum:'dda0dd',powderblue:'b0e0e6',purple:'800080',rebeccapurple:'663399',red:'ff0000',rosybrown:'bc8f8f',royalblue:'4169e1',saddlebrown:'8b4513',salmon:'fa8072',sandybrown:'f4a460',seagreen:'2e8b57',seashell:'fff5ee',sienna:'a0522d',silver:'c0c0c0',skyblue:'87ceeb',slateblue:'6a5acd',slategray:'708090',snow:'fffafa',springgreen:'00ff7f',steelblue:'4682b4',tan:'d2b48c',teal:'008080',thistle:'d8bfd8',tomato:'ff6347',turquoise:'40e0d0',violet:'ee82ee',wheat:'f5deb3',white:'ffffff',whitesmoke:'f5f5f5',yellow:'ffff00',yellowgreen:'9acd32'};
    const NAMED = Object.entries(NAMES).map(([n, h]) => [n, hexToRgb(h)]);
    function nearestName(rgb) {
        let best = null;
        let d = Infinity;
        for (const [n, c] of NAMED) {
            const e = deltaE(rgb, c);
            if (e < d) { d = e; best = n; }
        }
        return { name: best, rgb: NAMES[best], dE: d };
    }

    const fmt = {
        hex: rgbToHex,
        rgb: (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`,
        hsl: (c) => { const [h, s, l] = rgbToHsl(c); return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`; },
        oklch: (c) => { const [L, C, H] = rgbToOklch(c); return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${C < 1e-4 ? 0 : H.toFixed(1)})`; },
    };

    window.ColorMath = {
        clamp, toLin, toGam, hexToRgb, rgbToHex, rgbToHsl, hslToRgb, rgbToHsv, rgbToOklab, oklabToRgb, rgbToOklch,
        oklchToRgb, inGamut, maxChroma, deltaE, luminance, contrast, grade, bestText, simulate, nearestName, fmt,
    };
})();
