// Builds the icon sets the app uses.
//   public/js/icons.js          Lucide (default look), loaded at start
//   public/js/icons-ph-*.js     Phosphor in light / regular / duotone / fill, loaded
//                               only when a style that uses them is chosen
const fs = require('fs');
const lucide = {library:'library-big',left:'chevron-left',right:'chevron-right',pen:'pencil',hl:'highlighter',eraser:'eraser',stamp:'stamp',text:'type',palette:'palette',undo:'undo-2',redo:'redo-2',check:'check',zoomIn:'zoom-in',zoomOut:'zoom-out',twoUp:'columns-2',fit:'scan',fitWidth:'move-horizontal',share:'share',settings:'settings',more:'ellipsis-vertical',hide:'eye-off',show:'eye',camera:'camera',upload:'upload',trash:'trash-2',rename:'pen-line',send:'send',search:'search',user:'circle-user',sync:'refresh-cw',cloud:'cloud',cloudOff:'cloud-off',image:'image',music:'music',plus:'plus',rotate:'rotate-cw',wand:'wand-sparkles',x:'x',logout:'log-out',grid:'layout-grid',download:'download',hand:'hand',users:'users',key:'key-round',file:'file-text',sliders:'sliders-horizontal',menu:'menu',pedal:'footprints',listMusic:'list-music',up:'corner-left-up',folder:'folder',folderPlus:'folder-plus',folderInput:'folder-input',chevUp:'chevron-up',chevDown:'chevron-down',play:'play',drive:'hard-drive',copy:'copy',listPlus:'list-plus',shapes:'shapes',select:'mouse-pointer-2',contrast:'contrast',sparkles:'sparkles',sun:'sun',moon:'moon',straighten:'ruler',scanText:'scan-text',clock:'history',sortAZ:'arrow-down-a-z',bookOpen:'book-open',arrowLeft:'arrow-left',expand:'expand',switchCamera:'switch-camera'};
const phosphor = {library:'books',left:'caret-left',right:'caret-right',pen:'pencil-simple',hl:'highlighter',eraser:'eraser',stamp:'stamp',text:'text-t',palette:'palette',undo:'arrow-u-up-left',redo:'arrow-u-up-right',check:'check',zoomIn:'magnifying-glass-plus',zoomOut:'magnifying-glass-minus',twoUp:'columns',fit:'corners-out',fitWidth:'arrows-horizontal',share:'export',settings:'gear-six',more:'dots-three-vertical',hide:'eye-slash',show:'eye',camera:'camera',upload:'upload-simple',trash:'trash',rename:'pencil-line',send:'paper-plane-tilt',search:'magnifying-glass',user:'user-circle',sync:'arrows-clockwise',cloud:'cloud',cloudOff:'cloud-slash',image:'image',music:'music-notes',plus:'plus',rotate:'arrow-clockwise',wand:'magic-wand',x:'x',logout:'sign-out',grid:'squares-four',download:'download-simple',hand:'hand-pointing',users:'users',key:'key',file:'file-text',sliders:'sliders-horizontal',menu:'list',pedal:'footprints',listMusic:'playlist',up:'arrow-elbow-left-up',folder:'folder',folderPlus:'folder-plus',folderInput:'folder-open',chevUp:'caret-up',chevDown:'caret-down',play:'play',drive:'hard-drive',copy:'copy',listPlus:'list-plus',shapes:'shapes',select:'cursor',contrast:'circle-half',sparkles:'sparkle',sun:'sun',moon:'moon',straighten:'ruler',scanText:'scan',clock:'clock-counter-clockwise',sortAZ:'sort-ascending',bookOpen:'book-open',arrowLeft:'arrow-left',expand:'arrows-out',switchCamera:'camera-rotate'};
const clean = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\s*\n\s*/g, ' ').replace(/class="[^"]*"/, '').replace(/width="(24|256)"/, '').replace(/height="(24|256)"/, '').trim();
let out = '// Icons from Lucide (ISC license) https://lucide.dev\nexport const ICONS = {\n';
for (const [k, n] of Object.entries(lucide)) out += `  ${k}: ${JSON.stringify(clean(fs.readFileSync(`node_modules/lucide-static/icons/${n}.svg`, 'utf8')))},\n`;
fs.writeFileSync('public/js/icons.js', out + '};\n');
for (const w of ['light', 'regular', 'duotone', 'fill']) {
  let o = `// Phosphor icons, ${w} (MIT license) https://phosphoricons.com\nexport default {\n`;
  for (const [k, n] of Object.entries(phosphor)) {
    const f = w === 'regular' ? `${n}.svg` : `${n}-${w}.svg`;
    let svg = clean(fs.readFileSync(`node_modules/@phosphor-icons/core/assets/${w}/${f}`, 'utf8'));
    svg = svg.replace('<svg ', '<svg data-set="ph" ');
    o += `  ${k}: ${JSON.stringify(svg)},\n`;
  }
  fs.writeFileSync(`public/js/icons-ph-${w}.js`, o + '};\n');
}
