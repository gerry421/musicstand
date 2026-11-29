#!/bin/sh
# Re-fetch the bundled libraries (only needed when upgrading them).
set -e
cd "$(dirname "$0")/.."
npm install
cp node_modules/pdfjs-dist/build/pdf.min.mjs node_modules/pdfjs-dist/build/pdf.worker.min.mjs public/vendor/
cp node_modules/opensheetmusicdisplay/build/opensheetmusicdisplay.min.js public/vendor/
cp node_modules/pdf-lib/dist/pdf-lib.min.js public/vendor/
npx esbuild tools/midi-entry.js --bundle --format=esm --minify --outfile=public/vendor/tonejs-midi.mjs
node tools/build-icons.js
echo "Vendor files updated. Bump VERSION in public/sw.js so devices pick up the change."
