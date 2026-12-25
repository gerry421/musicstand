// Renders MusicXML (.musicxml/.xml/.mxl) into letter-size SVG pages with
// OpenSheetMusicDisplay. SVG pages stay sharp at any zoom level.
let osmdLoading = null;

function loadOSMD() {
  if (window.opensheetmusicdisplay) return Promise.resolve(window.opensheetmusicdisplay);
  if (!osmdLoading) {
    osmdLoading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = new URL('../vendor/opensheetmusicdisplay.min.js', import.meta.url).href;
      s.onload = () => res(window.opensheetmusicdisplay);
      s.onerror = () => rej(new Error('Could not load the notation engine'));
      document.head.append(s);
    });
  }
  return osmdLoading;
}

export function bufferToBinaryString(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
}

// source: string (MusicXML text, or binary string of a .mxl zip)
export async function renderScore(source, { pageFormat = 'Letter_P' } = {}) {
  const lib = await loadOSMD();
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-30000px', top: '0', width: '1100px', background: '#fff' });
  document.body.append(host);
  try {
    const osmd = new lib.OpenSheetMusicDisplay(host, {
      backend: 'svg',
      autoResize: false,
      drawTitle: true,
      drawSubtitle: true,
      drawComposer: true,
      drawLyricist: true,
      drawPartNames: true,
      drawCredits: true,
      pageFormat,
      pageBackgroundColor: '#FFFFFF',
      newSystemFromXML: true,
      newPageFromXML: true,
    });
    await osmd.load(source);
    osmd.render();
    const title = (osmd.Sheet && (osmd.Sheet.TitleString || osmd.Sheet.Title?.text)) || '';
    const composer = (osmd.Sheet && (osmd.Sheet.ComposerString || osmd.Sheet.Composer?.text)) || '';
    const svgs = [...host.querySelectorAll('svg')];
    if (!svgs.length) throw new Error('Nothing was drawn for this score');
    const ser = new XMLSerializer();
    const pages = [];
    const sizes = [];
    for (const svg of svgs) {
      const w = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
      const h = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
      if (!svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svg.setAttribute('width', w);
      svg.setAttribute('height', h);
      svg.style.background = '#fff';
      let text = ser.serializeToString(svg);
      // give it a solid white page background
      text = text.replace(/(<svg[^>]*>)/, `$1<rect x="0" y="0" width="${w}" height="${h}" fill="#fff"/>`);
      pages.push(text);
      sizes.push({ w: Math.round(w), h: Math.round(h) });
    }
    return { pages, sizes, title: String(title).trim(), composer: String(composer).trim() };
  } finally {
    host.remove();
  }
}

export async function svgToCanvas(svgText, widthPx) {
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = img.naturalHeight / img.naturalWidth || 1.294;
    const c = document.createElement('canvas');
    c.width = Math.round(widthPx);
    c.height = Math.round(widthPx * ratio);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
