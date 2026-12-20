// Shared helpers for the PDF tools: library loading, file intake, page rendering, paper sizes and a sample document.
export const MM = 72 / 25.4; // PDF points per millimetre
export const PAPERS = {
    A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6],
};

let pdfLib;
let pdfjs;
export async function libs() {
    if (!pdfLib) {
        [pdfLib, pdfjs] = await Promise.all([
            import('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.esm.min.js'),
            import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.3.136/build/pdf.min.mjs'),
        ]);
        pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.3.136/build/pdf.worker.min.mjs';
    }
    return { PDFLib: pdfLib, pdfjs };
}

export const $ = (id) => document.getElementById(id);

export function fmtBytes(n) {
    if (!(n > 0)) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

export const mm = (pt) => pt / MM;

// Name a page size if it matches a standard paper within 2 mm, in either orientation.
export function paperName(wPt, hPt) {
    const w = mm(wPt);
    const h = mm(hPt);
    for (const [name, [a, b]] of Object.entries(PAPERS)) {
        if (Math.abs(w - a) < 2 && Math.abs(h - b) < 2) return `${name} portrait`;
        if (Math.abs(w - b) < 2 && Math.abs(h - a) < 2) return `${name} landscape`;
    }
    return 'custom';
}

export function sizeLabel(wPt, hPt) {
    return `${mm(wPt).toFixed(0)} × ${mm(hPt).toFixed(0)} mm`;
}

export function safeName(name) {
    return name.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '_').slice(0, 200) || 'document.pdf';
}

export function download(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// Wire a drop zone and a file input to one callback.
export function intake(zone, input, onFile, onError) {
    const take = (files) => {
        const f = files?.[0];
        if (!f) return;
        if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) { onError('Choose a PDF file.'); return; }
        onFile(f);
    };
    input.addEventListener('change', () => take(input.files));
    ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove('is-over'); }));
    zone.addEventListener('drop', (e) => take(e.dataTransfer.files));
}

// Render a page to a canvas so that its longer side is about `px` pixels. Returns the canvas.
export async function renderPage(doc, index, px) {
    const page = await doc.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const scale = px / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
}

// A small test document: pages of different sizes with text blocks placed off-centre, so both tools have work to do.
export async function samplePdf() {
    const { PDFLib } = await libs();
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.TimesRoman);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const lorem = 'The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. How vexingly quick daft zebras jump. '.repeat(3);
    const specs = [
        { size: [210, 297], box: [40, 50, 120, 190], title: 'Chapter 1: Margins' },
        { size: [210, 297], box: [55, 45, 120, 200], title: 'Chapter 2: Crop boxes' },
        { size: [215.9, 279.4], box: [30, 70, 150, 120], title: 'A US Letter page' },
        { size: [297, 210], box: [60, 40, 170, 110], title: 'A landscape table' },
        { size: [148, 210], box: [20, 25, 105, 150], title: 'An A5 page' },
    ];
    specs.forEach((s, n) => {
        const [W, H] = s.size.map((v) => v * MM);
        const page = doc.addPage([W, H]);
        const [x, yTop, w, h] = s.box.map((v) => v * MM);
        const y = H - yTop;
        page.drawText(s.title, { x, y: y - 16, size: 15, font: bold, color: rgb(0.1, 0.2, 0.4) });
        const words = lorem.split(' ');
        let line = '';
        let ly = y - 40;
        for (const word of words) {
            const t = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(t, 10.5) > w) {
                if (ly < y - h + 20) break;
                page.drawText(line, { x, y: ly, size: 10.5, font, color: rgb(0.15, 0.15, 0.15) });
                line = word;
                ly -= 14;
            } else line = t;
        }
        page.drawRectangle({ x, y: y - h, width: w, height: 3, color: rgb(0.85, 0.45, 0.2) });
        page.drawText(`${n + 1}`, { x: x + w / 2, y: y - h - 18, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
    });
    const bytes = await doc.save();
    return new File([bytes], 'sample.pdf', { type: 'application/pdf' });
}
