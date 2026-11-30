const fs=require('fs');
const names={library:'library-big',left:'chevron-left',right:'chevron-right',pen:'pencil',hl:'highlighter',eraser:'eraser',stamp:'stamp',text:'type',palette:'palette',undo:'undo-2',redo:'redo-2',check:'check',zoomIn:'zoom-in',zoomOut:'zoom-out',twoUp:'columns-2',fit:'scan',fitWidth:'move-horizontal',share:'share',settings:'settings',more:'ellipsis-vertical',hide:'eye-off',show:'eye',camera:'camera',upload:'upload',trash:'trash-2',rename:'pen-line',send:'send',search:'search',user:'circle-user',sync:'refresh-cw',cloud:'cloud',cloudOff:'cloud-off',image:'image',music:'music',plus:'plus',rotate:'rotate-cw',wand:'wand-sparkles',x:'x',logout:'log-out',grid:'layout-grid',download:'download',hand:'hand',users:'users',key:'key-round',file:'file-text',sliders:'sliders-horizontal',menu:'menu',pedal:'footprints',listMusic:'list-music',up:'corner-left-up',folder:'folder',folderPlus:'folder-plus',folderInput:'folder-input',chevUp:'chevron-up',chevDown:'chevron-down',play:'play',drive:'hard-drive',copy:'copy',listPlus:'list-plus',shapes:'shapes',select:'mouse-pointer-2',contrast:'contrast',sparkles:'sparkles',sun:'sun',moon:'moon',straighten:'ruler',scanText:'scan-text'};
let out='// Icons from Lucide (ISC license) https://lucide.dev\nexport const ICONS = {\n';
for(const [k,n] of Object.entries(names)){
  let s=fs.readFileSync(`node_modules/lucide-static/icons/${n}.svg`,'utf8');
  s=s.replace(/<!--[\s\S]*?-->/g,'').replace(/\s*\n\s*/g,' ').replace(/class="[^"]*"/,'').replace(/width="24"/,'').replace(/height="24"/,'').trim();
  out+=`  ${k}: ${JSON.stringify(s)},\n`;
}
out+='};\n';
fs.writeFileSync('public/js/icons.js',out);
