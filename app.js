/* CoverPad Studio. Todo el procesamiento de imágenes ocurre en el navegador. */
"use strict";

const SIDE = 1078;
const PAD = 178;
const $ = (id) => document.getElementById(id);
const settingIds = ["blur", "band", "blend", "darken", "desaturate", "quality"];
const defaults = { blur: 65, band: 36, blend: 48, darken: 0, desaturate: 0, quality: 95 };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const position = () => document.querySelector('input[name="position"]:checked').value;
class Cancelled extends Error {}

let items = [{ name: "Ejemplo · Solsticio", demo: true }];
let selected = 0;
let cachedItem = null;
let cachedCover = null;
let result = null;
let currentCover = null;
let view = "extended";
let generation = 0;
let previewRevision = 0;
let debounce = 0;
let exporting = false;
let demoPixels = null;

function settings() {
  return {
    blur: +$("blur").value, band: +$("band").value, blend: +$("blend").value,
    darken: +$("darken").value / 100, desaturate: +$("desaturate").value / 100,
    quality: +$("quality").value / 100, position: position()
  };
}

function updateLabels() {
  for (const id of settingIds) {
    const el = $(id);
    const value = +el.value;
    const fill = 100 * (value - +el.min) / (+el.max - +el.min);
    el.style.setProperty("--fill", fill + "%");
    $(id + "-value").textContent = value +
      (id === "band" || id === "blend" ? " px" :
        id === "darken" || id === "desaturate" || id === "quality" ? " %" : "");
  }
  const jpg = $("format").value === "jpg";
  $("quality-setting").hidden = !jpg;
  $("download-label").textContent = "Descargar " + (jpg ? "JPG" : "PNG");
  const hints = {
    top: "356 px abajo. La portada queda arriba.",
    center: "178 px arriba y 178 px abajo.",
    bottom: "356 px arriba. La portada queda abajo."
  };
  $("position-hint").textContent = hints[position()];
}

function message(text = "", error = false) {
  $("message").textContent = text;
  $("message").hidden = !text;
  $("message").classList.toggle("error", error);
}

function setReady(ready) {
  $("download").disabled = !ready || exporting;
  $("download-all").hidden = items.length < 2;
  $("download-all").disabled = !ready || exporting;
}

function drawDemo() {
  if (demoPixels) return demoPixels;
  const c = document.createElement("canvas");
  c.width = c.height = SIDE;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const sky = ctx.createLinearGradient(0, 0, 0, SIDE);
  sky.addColorStop(0, "#29213f");
  sky.addColorStop(.43, "#a4505b");
  sky.addColorStop(.65, "#eb9d6a");
  sky.addColorStop(1, "#36233a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SIDE, SIDE);
  const glow = ctx.createRadialGradient(670, 382, 30, 670, 382, 440);
  glow.addColorStop(0, "#ffb87c88");
  glow.addColorStop(1, "#ff9d6d00");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SIDE, SIDE);
  const sun = ctx.createLinearGradient(0, 210, 0, 550);
  sun.addColorStop(0, "#ffe0a0");
  sun.addColorStop(1, "#ef9365");
  ctx.fillStyle = sun;
  ctx.beginPath(); ctx.arc(670, 379, 177, 0, Math.PI * 2); ctx.fill();
  const layers = [
    [545, 42, "#b66261"], [611, 65, "#854558"], [686, 75, "#57354d"],
    [777, 64, "#3c2b43"], [874, 55, "#2d2439"]
  ];
  layers.forEach(([base, amp, color], index) => {
    const ridge = (x) => base + amp * (
      .62 * Math.sin(x / (106 + index * 18) + index * 1.8) +
      .27 * Math.sin(x / (43 + index * 7) + index) +
      .11 * Math.sin(x / 19 + index * 2)
    );
    ctx.beginPath(); ctx.moveTo(0, SIDE); ctx.lineTo(0, ridge(0));
    for (let x = 0; x <= SIDE; x += 4) ctx.lineTo(x, ridge(x));
    ctx.lineTo(SIDE, SIDE); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = "#f3b38b28"; ctx.lineWidth = 1.2;
    for (let j = 1; j < 9; j++) {
      ctx.beginPath();
      for (let x = 0; x <= SIDE; x += 5) {
        const y = ridge(x) + j * (8 + index * 2);
        if (!x) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  });
  // Grano determinista y tipografía del ejemplo creado localmente.
  let seed = 71237;
  for (let i = 0; i < 34000; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % SIDE;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % SIDE;
    ctx.fillStyle = i % 2 ? "#ffe6c01b" : "#1a10251a";
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = "#f8ddbc";
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.fillText("E S T U D I O   /   0 0 1", 62, 75);
  ctx.strokeStyle = "#f8ddbc88"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(62, 94); ctx.lineTo(222, 94); ctx.stroke();
  ctx.fillStyle = "#ffe5c5";
  ctx.font = "100px Georgia, serif";
  ctx.fillText("Solsticio", 57, 956);
  ctx.font = "600 17px system-ui, sans-serif";
  ctx.fillText("S E R I E   D E   E S T U D I O S", 64, 997);
  demoPixels = ctx.getImageData(0, 0, SIDE, SIDE);
  return demoPixels;
}

// Lectura de perfiles ICC de JPEG, PNG y WebP.
const ascii = (bytes, start, length) =>
  String.fromCharCode(...bytes.subarray(start, start + length));
const u32be = (b, p) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(p);
const u32le = (b, p) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(p, true);
const joinBytes = (parts) => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
};

function jpegSegments(bytes) {
  const segments = [];
  for (let p = 2; p + 3 < bytes.length;) {
    const start = p;
    if (bytes[p++] !== 255) break;
    while (p < bytes.length && bytes[p] === 255) p++;
    const marker = bytes[p++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (p + 2 > bytes.length) break;
    const length = (bytes[p] << 8) | bytes[p + 1];
    if (length < 2 || p + length > bytes.length) break;
    segments.push({ start, end: p + length, marker, data: p + 2 });
    p += length;
  }
  return segments;
}

async function readIcc(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216) {
    const segments = jpegSegments(bytes);
    const chunks = [];
    let cmyk = false;
    for (const s of segments) {
      if ([0xc0, 0xc1, 0xc2, 0xc3].includes(s.marker) && s.data + 6 < s.end) {
        cmyk = bytes[s.data + 5] === 4;
      }
      if (s.marker === 0xe2 && ascii(bytes, s.data, 12) === "ICC_PROFILE\0" && s.end >= s.data + 14) {
        chunks.push({ index: bytes[s.data + 12], count: bytes[s.data + 13],
          bytes: bytes.slice(s.data + 14, s.end) });
      }
    }
    if (!chunks.length) return { icc: null, cmyk };
    chunks.sort((a, b) => a.index - b.index);
    if (chunks.length !== chunks[0].count || chunks.some((c, i) => c.index !== i + 1 || c.count !== chunks.length)) {
      throw new Error("El perfil ICC del JPEG está incompleto.");
    }
    return { icc: joinBytes(chunks.map((c) => c.bytes)), cmyk };
  }
  if (ascii(bytes, 1, 3) === "PNG") {
    for (let p = 8; p + 12 <= bytes.length;) {
      const size = u32be(bytes, p), type = ascii(bytes, p + 4, 4);
      if (size > bytes.length - p - 12) break;
      if (type === "iCCP") {
        const chunk = bytes.subarray(p + 8, p + 8 + size);
        const end = chunk.indexOf(0);
        if (end < 0 || chunk[end + 1] !== 0 || typeof DecompressionStream === "undefined") {
          throw new Error("Este navegador no puede leer el perfil ICC del PNG.");
        }
        const stream = new Blob([chunk.subarray(end + 2)]).stream().pipeThrough(new DecompressionStream("deflate"));
        return { icc: new Uint8Array(await new Response(stream).arrayBuffer()), cmyk: false };
      }
      p += size + 12;
    }
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    for (let p = 12; p + 8 <= bytes.length;) {
      const size = u32le(bytes, p + 4), type = ascii(bytes, p, 4);
      if (size > bytes.length - p - 8) break;
      if (type === "ICCP") return { icc: bytes.slice(p + 8, p + 8 + size), cmyk: false };
      p += 8 + size + (size & 1);
    }
  }
  return { icc: null, cmyk: false };
}

function sinc(x) {
  if (Math.abs(x) < 1e-8) return 1;
  const p = Math.PI * x;
  return Math.sin(p) / p;
}

function lanczosTaps(srcSize, dstSize) {
  const scale = Math.max(1, srcSize / dstSize);
  const radius = 3 * scale;
  const taps = [];
  for (let d = 0; d < dstSize; d++) {
    const center = (d + .5) * srcSize / dstSize - .5;
    const indices = [], weights = [];
    let sum = 0;
    for (let s = Math.ceil(center - radius); s <= Math.floor(center + radius); s++) {
      if (s < 0 || s >= srcSize) continue;
      const x = (s - center) / scale;
      const w = Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0;
      indices.push(s); weights.push(w); sum += w;
    }
    taps.push({ indices, weights: weights.map((w) => w / sum) });
  }
  return taps;
}

async function resizeLanczos(image, check) {
  const n = image.width;
  if (n === SIDE) return image;
  const taps = lanczosTaps(n, SIDE);
  const src = image.data;
  const tmp = new Float32Array(n * SIDE * 4);
  for (let y = 0; y < n; y++) {
    if (y % 48 === 0) { check(); await tick(); }
    for (let x = 0; x < SIDE; x++) {
      const { indices, weights } = taps[x];
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < indices.length; k++) {
        const p = (y * n + indices[k]) * 4, alpha = src[p + 3] / 255, w = weights[k];
        r += src[p] * alpha * w; g += src[p + 1] * alpha * w;
        b += src[p + 2] * alpha * w; a += alpha * w;
      }
      const q = (y * SIDE + x) * 4;
      tmp[q] = r; tmp[q + 1] = g; tmp[q + 2] = b; tmp[q + 3] = a;
    }
  }
  const out = new ImageData(SIDE, SIDE);
  for (let y = 0; y < SIDE; y++) {
    if (y % 48 === 0) { check(); await tick(); }
    const { indices, weights } = taps[y];
    for (let x = 0; x < SIDE; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < indices.length; k++) {
        const p = (indices[k] * SIDE + x) * 4, w = weights[k];
        r += tmp[p] * w; g += tmp[p + 1] * w;
        b += tmp[p + 2] * w; a += tmp[p + 3] * w;
      }
      const q = (y * SIDE + x) * 4;
      if (a > 1e-6) {
        out.data[q] = r / a; out.data[q + 1] = g / a; out.data[q + 2] = b / a;
      }
      out.data[q + 3] = clamp(a, 0, 1) * 255;
    }
  }
  return out;
}

async function loadCover(item, check = () => {}) {
  if (item === cachedItem && cachedCover) return cachedCover;
  if (item.demo) {
    const cover = { pixels: drawDemo(), icc: null, warning: "" };
    if (item === items[selected]) { cachedItem = item; cachedCover = cover; }
    return cover;
  }
  const bytes = new Uint8Array(await item.file.arrayBuffer());
  check();
  let icc = null, cmyk = false, warning = "";
  try { ({ icc, cmyk } = await readIcc(bytes)); }
  catch (e) { warning = e.message + " Se exportará sin el perfil original."; }
  if (icc && (icc.length < 128 || ascii(icc, 36, 4) !== "acsp" ||
    ascii(icc, 16, 4) !== "RGB " || cmyk)) {
    icc = null;
    warning = "El perfil no es RGB compatible. El navegador convierte el color y no se adjunta el perfil original.";
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(item.file, {
      colorSpaceConversion: warning || cmyk ? "default" : "none",
      premultiplyAlpha: "none", imageOrientation: "from-image"
    });
  } catch (_) {
    bitmap = await createImageBitmap(item.file);
    if (icc) warning = "El navegador convirtió el color; el perfil original no se adjuntará.";
    icc = null;
  }
  try {
    check();
    if (bitmap.width !== bitmap.height) {
      throw new Error("La imagen mide " + bitmap.width + " × " + bitmap.height + " px. Se requiere una imagen 1:1.");
    }
    // Las imágenes muy grandes se prefiltran para limitar el uso de memoria.
    const n = Math.min(bitmap.width, 4096);
    if (n < bitmap.width) warning += (warning ? " " : "") + "Imagen grande prefiltrada antes de LANCZOS.";
    const c = document.createElement("canvas");
    c.width = c.height = n;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, n, n);
    const pixels = await resizeLanczos(ctx.getImageData(0, 0, n, n), check);
    const cover = { pixels, icc, warning };
    if (item === items[selected]) { cachedItem = item; cachedCover = cover; }
    return cover;
  } finally { bitmap.close(); }
}

function matteColor(pixels) {
  let r = 0, g = 0, b = 0, total = 0;
  for (let p = 0; p < pixels.data.length; p += 4 * 31) {
    const a = pixels.data[p + 3] / 255;
    r += pixels.data[p] * a; g += pixels.data[p + 1] * a;
    b += pixels.data[p + 2] * a; total += a;
  }
  return total ? [r / total, g / total, b / total] : [128, 128, 128];
}

function reflect(x, n) {
  const period = 2 * n - 2;
  x = ((x % period) + period) % period;
  return x < n ? x : period - x;
}

function boxRadii(sigma) {
  const ideal = Math.sqrt(12 * sigma * sigma / 3 + 1);
  let low = Math.floor(ideal);
  if (low % 2 === 0) low--;
  low = Math.max(1, low);
  const high = low + 2;
  const m = clamp(Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4)), 0, 3);
  return Array.from({ length: 3 }, (_, i) => ((i < m ? low : high) - 1) / 2);
}

async function boxPass(src, radius, horizontal, check) {
  if (!radius) return src;
  const dst = new Float32Array(src.length);
  const height = src.length / (SIDE * 3);
  const length = horizontal ? SIDE : height;
  const lines = horizontal ? height : SIDE;
  const stride = horizontal ? 3 : SIDE * 3;
  const divisor = 2 * radius + 1;
  for (let line = 0; line < lines; line++) {
    if (line % 64 === 0) { check(); await tick(); }
    const base = horizontal ? line * SIDE * 3 : line * 3;
    let r = 0, g = 0, b = 0;
    for (let i = -radius; i <= radius; i++) {
      const p = base + reflect(i, length) * stride;
      r += src[p]; g += src[p + 1]; b += src[p + 2];
    }
    for (let i = 0; i < length; i++) {
      const p = base + i * stride;
      dst[p] = r / divisor; dst[p + 1] = g / divisor; dst[p + 2] = b / divisor;
      const old = base + reflect(i - radius, length) * stride;
      const next = base + reflect(i + radius + 1, length) * stride;
      r += src[next] - src[old]; g += src[next + 1] - src[old + 1]; b += src[next + 2] - src[old + 2];
    }
  }
  return dst;
}

async function makeBand(pixels, top, cfg, matte, check, height) {
  const near = new Float32Array(SIDE * height * 3);
  const data = pixels.data;
  for (let y = 0; y < height; y++) {
    const pos = y === 0 ? 0 : clamp((y + .5) * cfg.band / height - .5, 0, cfg.band - 1);
    const lo = Math.floor(pos), hi = Math.min(cfg.band - 1, lo + 1), f = pos - lo;
    const row1 = top ? lo : SIDE - 1 - lo;
    const row2 = top ? hi : SIDE - 1 - hi;
    for (let x = 0; x < SIDE; x++) {
      const p1 = (row1 * SIDE + x) * 4, p2 = (row2 * SIDE + x) * 4;
      const a1 = data[p1 + 3] / 255, a2 = data[p2 + 3] / 255;
      const q = (y * SIDE + x) * 3;
      for (let c = 0; c < 3; c++) {
        near[q + c] = (data[p1 + c] * a1 + matte[c] * (1 - a1)) * (1 - f) +
          (data[p2 + c] * a2 + matte[c] * (1 - a2)) * f;
      }
    }
  }
  let blurred = near;
  if (cfg.blur > 0) {
    for (const radius of boxRadii(cfg.blur)) {
      blurred = await boxPass(blurred, radius, true, check);
      blurred = await boxPass(blurred, radius, false, check);
    }
  }
  const band = new Uint8ClampedArray(SIDE * height * 4);
  for (let y = 0; y < height; y++) {
    const t = clamp(y / (cfg.blend - 1), 0, 1);
    const weight = t * t * (3 - 2 * t);
    for (let x = 0; x < SIDE; x++) {
      const p = (y * SIDE + x) * 3, q = (y * SIDE + x) * 4;
      const lum = .299 * blurred[p] + .587 * blurred[p + 1] + .114 * blurred[p + 2];
      for (let c = 0; c < 3; c++) {
        const adjusted = (blurred[p + c] * (1 - cfg.desaturate) + lum * cfg.desaturate) * (1 - cfg.darken);
        band[q + c] = near[p + c] * (1 - weight) + adjusted * weight;
      }
      band[q + 3] = 255;
    }
  }
  return band;
}

async function extend(pixels, cfg, check = () => {}) {
  const matte = matteColor(pixels);
  const topPad = cfg.position === "top" ? 0 : cfg.position === "bottom" ? 2 * PAD : PAD;
  const bottomPad = 2 * PAD - topPad;
  const top = topPad ? await makeBand(pixels, true, cfg, matte, check, topPad) : null;
  const bottom = bottomPad ? await makeBand(pixels, false, cfg, matte, check, bottomPad) : null;
  check();
  const out = new ImageData(SIDE, SIDE + 2 * PAD);
  const row = SIDE * 4;
  out.data.set(pixels.data, topPad * row);
  for (let y = 0; y < topPad; y++) {
    out.data.set(top.subarray(y * row, (y + 1) * row), (topPad - 1 - y) * row);
  }
  for (let y = 0; y < bottomPad; y++) {
    out.data.set(bottom.subarray(y * row, (y + 1) * row), (topPad + SIDE + y) * row);
  }
  return out;
}

function drawPreview() {
  const data = view === "original" ? currentCover && currentCover.pixels : result;
  if (!data) return;
  const revision = ++previewRevision;
  const canvas = $("preview");
  canvas.width = data.width; canvas.height = data.height;
  canvas.getContext("2d").putImageData(data, 0, 0);
  $("dimensions").textContent = data.width + " × " + data.height + " px";
  $("ratio").textContent = view === "original" ? "1:1" : "3:4 aprox.";
  $("view-original").setAttribute("aria-pressed", String(view === "original"));
  $("view-extended").setAttribute("aria-pressed", String(view === "extended"));
  // El PNG temporal permite al navegador interpretar el perfil RGB incrustado.
  if (currentCover && currentCover.icc) {
    const cover = currentCover;
    (async () => {
      try {
        const blob = await encode(data, cover, "png", 1);
        const bitmap = await createImageBitmap(blob);
        try {
          if (revision === previewRevision) {
            canvas.getContext("2d").drawImage(bitmap, 0, 0);
          }
        } finally { bitmap.close(); }
      } catch (_) {
        // La vista básica sigue disponible si el navegador no interpreta el perfil.
      }
    })();
  }
}

async function render(version) {
  const check = () => { if (version !== generation) throw new Cancelled(); };
  $("preview-status").textContent = "Procesando";
  setReady(false); message();
  try {
    const cover = await loadCover(items[selected], check);
    check();
    const extended = await extend(cover.pixels, settings(), check);
    check();
    currentCover = cover; result = extended;
    drawPreview();
    $("preview-status").textContent = "Vista local";
    $("current-name").textContent = items[selected].name;
    if (cover.warning) message(cover.warning);
    setReady(true);
  } catch (e) {
    if (e instanceof Cancelled || version !== generation) return;
    previewRevision++;
    result = null; currentCover = null;
    $("preview").getContext("2d").clearRect(0, 0, $("preview").width, $("preview").height);
    $("preview-status").textContent = "Sin vista previa";
    message(e.message || "No se pudo procesar la imagen.", true);
  }
}

function scheduleRender() {
  const version = ++generation;
  previewRevision++;
  clearTimeout(debounce);
  setReady(false);
  $("preview-status").textContent = "Pendiente";
  debounce = setTimeout(() => render(version), 180);
}

function updateFileList() {
  const list = $("file-list");
  list.replaceChildren();
  list.hidden = items.length < 2;
  items.forEach((item, i) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "file-item"; button.textContent = item.name;
    button.setAttribute("aria-current", String(i === selected));
    button.addEventListener("click", () => {
      selected = i; cachedItem = null; cachedCover = null;
      $("current-name").textContent = items[i].name;
      updateFileList(); scheduleRender();
    });
    list.append(button);
  });
}

function chooseFiles(files) {
  const supported = Array.from(files).filter((f) => /\.(png|jpe?g|webp|bmp)$/i.test(f.name));
  if (!supported.length) { message("Selecciona archivos PNG, JPG, WebP o BMP.", true); return; }
  items = supported.map((file) => ({ file, name: file.webkitRelativePath || file.name }));
  selected = 0; cachedItem = null; cachedCover = null; result = null; currentCover = null;
  $("current-name").textContent = items[0].name;
  updateFileList(); scheduleRender();
}

// CRC-32 y estructuras binarias para PNG, JPEG y ZIP sin bibliotecas externas.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const textBytes = (s) => new TextEncoder().encode(s);
function pngChunk(type, data) {
  const body = joinBytes([textBytes(type), data]);
  const out = new Uint8Array(body.length + 8), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(out.length - 4, crc32(body));
  return out;
}

async function embedPngIcc(bytes, icc) {
  if (typeof CompressionStream === "undefined") {
    throw new Error("Este navegador no puede guardar el perfil ICC en PNG. Prueba JPG o un navegador actualizado.");
  }
  const stream = new Blob([icc]).stream().pipeThrough(new CompressionStream("deflate"));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const profile = pngChunk("iCCP", joinBytes([textBytes("CoverPad"), new Uint8Array([0, 0]), compressed]));
  const parts = [bytes.subarray(0, 8)];
  for (let p = 8; p + 12 <= bytes.length;) {
    const size = u32be(bytes, p), type = ascii(bytes, p + 4, 4), end = p + size + 12;
    if (end > bytes.length) throw new Error("PNG de salida no válido.");
    if (!["iCCP", "sRGB", "gAMA", "cHRM"].includes(type)) parts.push(bytes.subarray(p, end));
    if (type === "IHDR") parts.push(profile);
    p = end;
  }
  return joinBytes(parts);
}

function embedJpegIcc(bytes, icc) {
  const parts = [bytes.subarray(0, 2)];
  const count = Math.ceil(icc.length / 65519);
  if (count > 255) throw new Error("El perfil ICC es demasiado grande para JPEG.");
  for (let i = 0; i < count; i++) {
    const chunk = icc.subarray(i * 65519, (i + 1) * 65519);
    const length = chunk.length + 16;
    parts.push(new Uint8Array([255, 0xe2, length >>> 8, length & 255]),
      textBytes("ICC_PROFILE\0"), new Uint8Array([i + 1, count]), chunk);
  }
  let start = 2;
  for (const s of jpegSegments(bytes)) {
    if (s.marker === 0xe2 && ascii(bytes, s.data, 12) === "ICC_PROFILE\0") {
      parts.push(bytes.subarray(start, s.start));
      start = s.end;
    }
  }
  parts.push(bytes.subarray(start));
  return joinBytes(parts);
}

async function encode(pixels, cover, fmt, quality) {
  if (fmt === "jpg") {
    for (let p = 3; p < pixels.data.length; p += 4) {
      if (pixels.data[p] !== 255) throw new Error("JPG no admite transparencia. Elige PNG.");
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = pixels.width; canvas.height = pixels.height;
  canvas.getContext("2d").putImageData(pixels, 0, 0);
  const type = fmt === "jpg" ? "image/jpeg" : "image/png";
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => value ? resolve(value) : reject(new Error("No se pudo codificar la imagen.")), type, quality);
  });
  if (!cover.icc) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const withIcc = fmt === "png" ? await embedPngIcc(bytes, cover.icc) : embedJpegIcc(bytes, cover.icc);
  return new Blob([withIcc], { type });
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function outputName(item, fmt) {
  const base = item.demo ? "solsticio" : item.file.name.replace(/\.[^.]+$/, "");
  return base.replace(/[\\/:*?"<>|]/g, "_") + "_pad." + fmt;
}

function zipHeader(size, signature) {
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return { bytes, view };
}

async function makeZip(entries) {
  if (entries.length > 65535) throw new Error("Demasiados archivos para un ZIP clásico.");
  const local = [], central = [], used = new Set();
  let offset = 0, centralSize = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const entry of entries) {
    let name = entry.name, counter = 2;
    while (used.has(name.toLowerCase())) name = entry.name.replace(/(\.[^.]+)$/, "_" + counter++ + "$1");
    used.add(name.toLowerCase());
    const filename = textBytes(name), data = new Uint8Array(await entry.blob.arrayBuffer());
    if (filename.length > 65535 || data.length + offset > 0xffffffff) throw new Error("El lote supera el límite del ZIP clásico.");
    const crc = crc32(data);
    const l = zipHeader(30, 0x04034b50);
    l.view.setUint16(4, 20, true); l.view.setUint16(6, 0x800, true);
    l.view.setUint16(10, time, true); l.view.setUint16(12, date, true);
    l.view.setUint32(14, crc, true); l.view.setUint32(18, data.length, true);
    l.view.setUint32(22, data.length, true); l.view.setUint16(26, filename.length, true);
    const c = zipHeader(46, 0x02014b50);
    c.view.setUint16(4, 20, true); c.view.setUint16(6, 20, true); c.view.setUint16(8, 0x800, true);
    c.view.setUint16(12, time, true); c.view.setUint16(14, date, true);
    c.view.setUint32(16, crc, true); c.view.setUint32(20, data.length, true);
    c.view.setUint32(24, data.length, true); c.view.setUint16(28, filename.length, true);
    c.view.setUint32(42, offset, true);
    local.push(l.bytes, filename, data); central.push(c.bytes, filename);
    offset += l.bytes.length + filename.length + data.length;
    centralSize += c.bytes.length + filename.length;
  }
  if (offset + centralSize > 0xffffffff) throw new Error("El lote supera el límite del ZIP clásico.");
  const end = zipHeader(22, 0x06054b50);
  end.view.setUint16(8, entries.length, true); end.view.setUint16(10, entries.length, true);
  end.view.setUint32(12, centralSize, true); end.view.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.bytes], { type: "application/zip" });
}

function exportBusy(busy) {
  exporting = busy;
  document.querySelectorAll(".controls button, .controls input, .controls select, .view-toggle button")
    .forEach((el) => { el.disabled = busy; });
  setReady(Boolean(result));
  if (!busy) $("download-all").disabled = !result;
}

async function download(all) {
  if (!result || exporting) return;
  const cfg = settings(), fmt = $("format").value;
  exportBusy(true); message();
  $("preview-status").textContent = "Exportando";
  try {
    if (!all) {
      const blob = await encode(result, currentCover, fmt, cfg.quality);
      saveBlob(blob, outputName(items[selected], fmt));
    } else {
      const entries = [];
      for (let i = 0; i < items.length; i++) {
        $("preview-status").textContent = "Lote " + (i + 1) + " de " + items.length;
        await tick();
        try {
          const cover = await loadCover(items[i]);
          const pixels = await extend(cover.pixels, cfg);
          const blob = await encode(pixels, cover, fmt, cfg.quality);
          entries.push({ name: outputName(items[i], fmt), blob });
        } catch (e) { throw new Error(items[i].name + ": " + e.message); }
      }
      saveBlob(await makeZip(entries), "coverpad_lote.zip");
    }
    message("Descarga preparada.");
  } catch (e) { message(e.message || "No se pudo exportar.", true); }
  finally {
    exportBusy(false);
    $("preview-status").textContent = "Vista local";
  }
}

for (const id of settingIds) {
  $(id).addEventListener("input", () => {
    updateLabels();
    if (id !== "quality") scheduleRender();
  });
}
document.querySelectorAll('input[name="position"]').forEach((el) => {
  el.addEventListener("change", () => { updateLabels(); scheduleRender(); });
});
$("format").addEventListener("change", updateLabels);
$("reset").addEventListener("click", () => {
  for (const id of settingIds) $(id).value = defaults[id];
  document.querySelector('input[name="position"][value="center"]').checked = true;
  updateLabels(); scheduleRender();
});
$("choose-files").addEventListener("click", () => $("file-input").click());
$("choose-folder").addEventListener("click", () => $("folder-input").click());
if (!("webkitdirectory" in $("folder-input"))) $("choose-folder").hidden = true;
for (const id of ["file-input", "folder-input"]) {
  $(id).addEventListener("change", (e) => {
    if (e.target.files.length) chooseFiles(e.target.files);
    e.target.value = "";
  });
}
$("demo-button").addEventListener("click", () => {
  items = [{ name: "Ejemplo · Solsticio", demo: true }];
  selected = 0; cachedItem = null; cachedCover = null; result = null; currentCover = null;
  $("current-name").textContent = items[0].name;
  updateFileList(); scheduleRender();
});
const drop = $("drop-zone");
for (const event of ["dragenter", "dragover"]) {
  drop.addEventListener(event, (e) => { e.preventDefault(); if (!exporting) drop.classList.add("dragging"); });
}
for (const event of ["dragleave", "drop"]) {
  drop.addEventListener(event, (e) => { e.preventDefault(); drop.classList.remove("dragging"); });
}
drop.addEventListener("drop", (e) => { if (!exporting) chooseFiles(e.dataTransfer.files); });
window.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
window.addEventListener("drop", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
$("view-original").addEventListener("click", () => { view = "original"; drawPreview(); });
$("view-extended").addEventListener("click", () => { view = "extended"; drawPreview(); });
$("download").addEventListener("click", () => download(false));
$("download-all").addEventListener("click", () => download(true));

updateLabels(); updateFileList(); scheduleRender();
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
