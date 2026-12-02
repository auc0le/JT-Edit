/* ===== JT-EDIT IMAGE IMPORT =====
 *
 * Turns any raster image (an <img> the browser has decoded) into a panel-sized
 * pixel array: 2D array of uppercase '#RRGGBB' strings, [row][col].
 *
 * Pure functions; the only DOM use is an offscreen <canvas> for resampling.
 * The Import image dialog (markup in index.html, wiring in app.js) calls
 * imageToPixelArray() for its preview and for the final import.
 *
 *   imageToPixelArray(img, targetWidth, targetHeight, options)
 *     options.mode        'fit' (letterbox, default) | 'fill' (cover and crop) | 'stretch'
 *     options.background  '#RRGGBB' behind letterbox bars and transparent pixels
 *     options.quantize    true -> the eight 3-bit panel colours, false -> full colour
 *     options.dither      true -> Floyd-Steinberg error diffusion (3-bit only)
 *
 *   ditherToPalette(rgbaData, width, height, palette, rect) -> [row][col] hex
 *   isPresetSize(width, height, presets)                    -> boolean
 *
 * Scaling draws the image onto a canvas of exactly targetWidth x targetHeight
 * with high-quality smoothing. Sources more than twice the target size are
 * halved step by step first: a single drawImage() call is a poor resampler at
 * 10x+ reductions (it skips most source pixels). The photo-sized data never
 * becomes a hex array; only the panel-sized result does.
 */
(function () {
    'use strict';

    // The eight colours a CoolLED1248 panel can show (every channel fully on or off)
    const PALETTE_3BIT = [
        [0, 0, 0],       // Black
        [255, 0, 0],     // Red
        [0, 255, 0],     // Green
        [0, 0, 255],     // Blue
        [255, 255, 0],   // Yellow
        [255, 0, 255],   // Magenta
        [0, 255, 255],   // Cyan
        [255, 255, 255]  // White
    ];

    const MODES = ['fit', 'fill', 'stretch'];

    function toHex(r, g, b) {
        return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase();
    }

    function clamp255(v) {
        return v < 0 ? 0 : (v > 255 ? 255 : v);
    }

    // Nearest 3-bit colour. Thresholding each channel at 128 is exactly what
    // app.js quantizeColor() computes with its Euclidean search over the cube's
    // corners (the channels are independent), so imports match painting.
    function nearest3bit(r, g, b) {
        return [r >= 128 ? 255 : 0, g >= 128 ? 255 : 0, b >= 128 ? 255 : 0];
    }

    // Nearest colour of an arbitrary palette (Euclidean distance in RGB)
    function nearestInPalette(r, g, b, palette) {
        if (palette === PALETTE_3BIT) return nearest3bit(r, g, b);
        let best = palette[0];
        let bestDist = Infinity;
        for (let i = 0; i < palette.length; i++) {
            const p = palette[i];
            const dr = r - p[0], dg = g - p[1], db = b - p[2];
            const d = dr * dr + dg * dg + db * db;
            if (d < bestDist) { bestDist = d; best = p; }
        }
        return best;
    }

    /**
     * Floyd-Steinberg error diffusion to a palette, serpentine scan.
     *
     * rgbaData is a Uint8ClampedArray (or any array) of RGBA bytes, row-major,
     * as returned by getImageData().data. Alpha is ignored: composite the image
     * over its background before calling. Each pixel's error is spread to its
     * unvisited neighbours (7/16 ahead, 3/16, 5/16, 1/16 on the next row); the
     * accumulated values are clamped to 0..255 so a long run of one colour
     * cannot build up an error "worm" that smears into the next region.
     *
     * rect ({ x, y, width, height }, optional) limits the diffusion to the part
     * of the canvas the picture was drawn on: pixels outside it (letterbox
     * bars) are mapped to their nearest colour and neither receive nor pass on
     * error, so the bars stay a flat background colour.
     *
     * Returns [row][col] uppercase hex strings using only palette colours.
     */
    function ditherToPalette(rgbaData, width, height, palette, rect) {
        palette = palette || PALETTE_3BIT;
        const w = width | 0, h = height | 0;
        const rx0 = rect ? Math.max(0, rect.x | 0) : 0;
        const ry0 = rect ? Math.max(0, rect.y | 0) : 0;
        const rx1 = rect ? Math.min(w, (rect.x | 0) + (rect.width | 0)) : w;
        const ry1 = rect ? Math.min(h, (rect.y | 0) + (rect.height | 0)) : h;
        const buf = new Float32Array(w * h * 3);
        for (let i = 0, j = 0; i < w * h; i++, j += 4) {
            buf[i * 3] = rgbaData[j];
            buf[i * 3 + 1] = rgbaData[j + 1];
            buf[i * 3 + 2] = rgbaData[j + 2];
        }

        const out = new Array(h);
        const push = (x, y, er, eg, eb, k) => {
            if (x < rx0 || x >= rx1 || y >= ry1) return;
            const i = (y * w + x) * 3;
            buf[i] = clamp255(buf[i] + er * k);
            buf[i + 1] = clamp255(buf[i + 1] + eg * k);
            buf[i + 2] = clamp255(buf[i + 2] + eb * k);
        };

        for (let y = 0; y < h; y++) {
            const row = new Array(w);
            const ltr = (y % 2) === 0;        // serpentine: alternate the scan direction
            const step = ltr ? 1 : -1;
            const inRow = y >= ry0 && y < ry1;
            for (let x = ltr ? 0 : w - 1; ltr ? x < w : x >= 0; x += step) {
                const i = (y * w + x) * 3;
                const r = buf[i], g = buf[i + 1], b = buf[i + 2];
                const c = nearestInPalette(r, g, b, palette);
                row[x] = toHex(c[0], c[1], c[2]);
                if (!inRow || x < rx0 || x >= rx1) continue;   // outside the picture: no diffusion
                const er = r - c[0], eg = g - c[1], eb = b - c[2];
                push(x + step, y, er, eg, eb, 7 / 16);
                push(x - step, y + 1, er, eg, eb, 3 / 16);
                push(x, y + 1, er, eg, eb, 5 / 16);
                push(x + step, y + 1, er, eg, eb, 1 / 16);
            }
            out[y] = row;
        }
        return out;
    }

    function makeCanvas(width, height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        return { canvas, ctx };
    }

    function sourceSize(img) {
        const w = img.naturalWidth || img.videoWidth || img.width;
        const h = img.naturalHeight || img.videoHeight || img.height;
        return { width: w | 0, height: h | 0 };
    }

    /**
     * Draw img onto a new canvas of exactly targetWidth x targetHeight.
     * The destination rectangle is snapped to whole pixels so letterbox bars are
     * pure background and the picture's edges are crisp. Returns the canvas;
     * canvas.drawnRect ({ x, y, width, height }) is where the picture landed.
     */
    function renderToCanvas(img, targetWidth, targetHeight, mode, background) {
        const tw = targetWidth | 0, th = targetHeight | 0;
        if (tw <= 0 || th <= 0) throw new Error('Target size must be positive');
        if (MODES.indexOf(mode) === -1) mode = 'fit';
        const { width: sw, height: sh } = sourceSize(img);
        if (sw <= 0 || sh <= 0) throw new Error('Image has no size');

        const { canvas, ctx } = makeCanvas(tw, th);
        ctx.fillStyle = background || '#000000';
        ctx.fillRect(0, 0, tw, th);
        canvas.drawnRect = { x: 0, y: 0, width: tw, height: th };

        // Same size: copy pixel for pixel (resampling would blur a panel-sized image)
        if (sw === tw && sh === th) {
            ctx.drawImage(img, 0, 0);
            return canvas;
        }

        // Source rectangle (fill crops it) and destination rectangle (fit shrinks it)
        let sx = 0, sy = 0, srcW = sw, srcH = sh;
        let dx = 0, dy = 0, dw = tw, dh = th;
        if (mode === 'fit') {
            const s = Math.min(tw / sw, th / sh);
            dw = Math.max(1, Math.min(tw, Math.round(sw * s)));
            dh = Math.max(1, Math.min(th, Math.round(sh * s)));
            dx = Math.floor((tw - dw) / 2);
            dy = Math.floor((th - dh) / 2);
        } else if (mode === 'fill') {
            const s = Math.max(tw / sw, th / sh);
            srcW = Math.min(sw, tw / s);
            srcH = Math.min(sh, th / s);
            sx = (sw - srcW) / 2;
            sy = (sh - srcH) / 2;
        }

        // Halve the source until it is within 2x of the destination, then draw once more
        let src = img;
        let curW = srcW, curH = srcH;
        while (curW > 2 * dw || curH > 2 * dh) {
            const nw = curW > 2 * dw ? Math.max(dw, Math.ceil(curW / 2)) : Math.ceil(curW);
            const nh = curH > 2 * dh ? Math.max(dh, Math.ceil(curH / 2)) : Math.ceil(curH);
            const step = makeCanvas(nw, nh);
            step.ctx.drawImage(src, sx, sy, curW, curH, 0, 0, nw, nh);
            src = step.canvas;
            sx = 0; sy = 0; curW = nw; curH = nh;
        }
        ctx.drawImage(src, sx, sy, curW, curH, dx, dy, dw, dh);
        canvas.drawnRect = { x: dx, y: dy, width: dw, height: dh };
        return canvas;
    }

    /**
     * Read a canvas back as [row][col] hex, optionally quantised or dithered to 3-bit.
     * options.rect (default canvas.drawnRect) is the area dithering may diffuse error in.
     */
    function canvasToPixelArray(canvas, options) {
        options = options || {};
        const quantize = options.quantize !== false;
        const dither = !!options.dither;
        const w = canvas.width, h = canvas.height;
        const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;   // one read only

        if (quantize && dither) {
            return ditherToPalette(data, w, h, PALETTE_3BIT, options.rect || canvas.drawnRect || null);
        }
        const out = new Array(h);
        let i = 0;
        for (let y = 0; y < h; y++) {
            const row = new Array(w);
            for (let x = 0; x < w; x++, i += 4) {
                if (quantize) {
                    const c = nearest3bit(data[i], data[i + 1], data[i + 2]);
                    row[x] = toHex(c[0], c[1], c[2]);
                } else {
                    row[x] = toHex(data[i], data[i + 1], data[i + 2]);
                }
            }
            out[y] = row;
        }
        return out;
    }

    /**
     * Scale an image to targetWidth x targetHeight and return it as a pixel array.
     * See the file header for the options.
     */
    function imageToPixelArray(img, targetWidth, targetHeight, options) {
        options = options || {};
        const canvas = renderToCanvas(img, targetWidth, targetHeight, options.mode || 'fit', options.background || '#000000');
        return canvasToPixelArray(canvas, options);
    }

    /** The panel presets as [{ value: 'HxW', label, width, height }], from #sizeDropdown. */
    function presetSizes(presets) {
        let values = presets;
        if (!values) {
            const select = typeof document !== 'undefined' ? document.getElementById('sizeDropdown') : null;
            values = select ? Array.from(select.options).map(o => ({ value: o.value, label: o.textContent.trim() })) : [];
        }
        return values
            .map(p => (typeof p === 'string' ? { value: p, label: p.replace('x', ' × ') } : p))
            .map(p => {
                const [h, w] = String(p.value).split('x').map(Number);
                return { value: p.value, label: p.label || `${h} × ${w}`, width: w, height: h };
            })
            .filter(p => p.width > 0 && p.height > 0);
    }

    /** True when width x height is exactly one of the panel presets ('HxW' strings or #sizeDropdown). */
    function isPresetSize(width, height, presets) {
        return presetSizes(presets).some(p => p.width === width && p.height === height);
    }

    window.JTEdit = window.JTEdit || {};
    window.JTEdit.imageImport = {
        imageToPixelArray,
        renderToCanvas,
        canvasToPixelArray,
        ditherToPalette,
        nearest3bit,
        isPresetSize,
        presetSizes,
        sourceSize,
        PALETTE_3BIT,
        MODES
    };
})();
