// MIDI → MusicXML, so MIDI files can be shown as notation.
// MIDI has no notation info, so this is an approximation: notes are snapped to a
// 16th-note grid, overlapping notes become chords, wide-range tracks (piano) are
// split into treble and bass staves at middle C, and drum tracks are skipped.
import { Midi } from '../vendor/tonejs-midi.mjs';

const SHARP = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]];
const FLAT = [['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]];
const MAJOR = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MINOR = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };
// duration in 16ths -> [type, dots]
const TYPES = { 16: ['whole', 0], 12: ['half', 1], 8: ['half', 0], 6: ['quarter', 1], 4: ['quarter', 0], 3: ['eighth', 1], 2: ['eighth', 0], 1: ['16th', 0] };
const SIZES = [16, 12, 8, 6, 4, 3, 2, 1];

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function splitDur(start, dur, beatLen) {
  // Break a duration into notatable pieces, preferring to start pieces on beats.
  // Off-beat pieces stop at the next beat so rhythms stay readable.
  const out = [];
  let pos = start;
  let left = dur;
  while (left > 0) {
    let max = left;
    if (pos % beatLen !== 0) max = Math.min(max, beatLen - (pos % beatLen));
    const size = SIZES.find((s) => s <= max) || 1;
    out.push(size);
    pos += size; left -= size;
  }
  return out;
}

function staffEvents(notes, totalLen) {
  // notes: [{s,e,m}] in 16ths. Returns list of {s, d, pitches[]} with rests (pitches=[]) filling gaps.
  const byStart = new Map();
  for (const n of notes) { if (!byStart.has(n.s)) byStart.set(n.s, []); byStart.get(n.s).push(n); }
  const starts = [...byStart.keys()].sort((a, b) => a - b);
  const ev = [];
  let cur = 0;
  starts.forEach((s, i) => {
    if (s < cur) return; // starts during previous chord: dropped (melodic overlap)
    if (s > cur) ev.push({ s: cur, d: s - cur, p: [] });
    const chord = byStart.get(s);
    const next = i + 1 < starts.length ? starts[i + 1] : Infinity;
    let end = Math.max(...chord.map((n) => n.e));
    end = Math.min(end, next);
    if (end <= s) end = s + 1;
    const pitches = [...new Set(chord.map((n) => n.m))].sort((a, b) => a - b);
    ev.push({ s, d: end - s, p: pitches });
    cur = end;
  });
  if (cur < totalLen) ev.push({ s: cur, d: totalLen - cur, p: [] });
  return ev;
}

export function midiToMusicXML(arrayBuffer, fallbackTitle = 'MIDI import') {
  const midi = new Midi(arrayBuffer);
  const ppq = midi.header.ppq || 480;
  const tick16 = ppq / 4;
  const tsig = midi.header.timeSignatures[0]?.timeSignature || [4, 4];
  let [beats, beatType] = tsig;
  if (![1, 2, 4, 8, 16].includes(beatType)) { beats = 4; beatType = 4; }
  const measureLen = Math.max(1, Math.round((beats * 16) / beatType));
  const beatLen = beatType === 8 && beats % 3 === 0 ? 6 : Math.max(1, 16 / beatType);
  const ksig = midi.header.keySignatures[0];
  let fifths = 0;
  if (ksig) fifths = (ksig.scale === 'minor' ? MINOR : MAJOR)[ksig.key] ?? 0;
  const spell = fifths < 0 ? FLAT : SHARP;
  const bpm = Math.round(midi.header.tempos[0]?.bpm || 0);
  const title = (midi.name || '').trim() || fallbackTitle;

  const tracks = midi.tracks.filter((t) => t.notes.length && t.channel !== 9 && !t.instrument?.percussion);
  if (!tracks.length) throw new Error('This MIDI file has no pitched notes to show.');

  let maxEnd = 0;
  const parts = tracks.map((t, idx) => {
    const notes = t.notes.map((n) => {
      const s = Math.round(n.ticks / tick16);
      const e = Math.max(s + 1, Math.round((n.ticks + n.durationTicks) / tick16));
      return { s, e, m: n.midi };
    });
    for (const n of notes) maxEnd = Math.max(maxEnd, n.e);
    const lo = Math.min(...notes.map((n) => n.m));
    const hi = Math.max(...notes.map((n) => n.m));
    const isPiano = (t.instrument?.family || '').includes('piano');
    const grand = isPiano || (lo < 55 && hi > 64);
    const median = notes.map((n) => n.m).sort((a, b) => a - b)[notes.length >> 1];
    const name = (t.name || t.instrument?.name || `Part ${idx + 1}`).trim();
    return { id: `P${idx + 1}`, name, notes, grand, bass: !grand && median < 55 };
  });
  const measures = Math.max(1, Math.ceil(maxEnd / measureLen));
  const total = measures * measureLen;

  const noteXml = (pitch, size, chord, tieStart, tieStop, staff, voice) => {
    const [type, dots] = TYPES[size];
    let x = '<note>';
    if (chord) x += '<chord/>';
    if (pitch == null) x += '<rest/>';
    else {
      const [step, alter] = spell[pitch % 12];
      x += `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${Math.floor(pitch / 12) - 1}</octave></pitch>`;
    }
    x += `<duration>${size}</duration>`;
    if (tieStop) x += '<tie type="stop"/>';
    if (tieStart) x += '<tie type="start"/>';
    x += `<voice>${voice}</voice><type>${type}</type>` + '<dot/>'.repeat(dots);
    if (staff) x += `<staff>${staff}</staff>`;
    if (tieStart || tieStop) x += `<notations>${tieStop ? '<tied type="stop"/>' : ''}${tieStart ? '<tied type="start"/>' : ''}</notations>`;
    return x + '</note>';
  };

  // Build per-measure note XML for one staff.
  const renderStaff = (notes, staff, voice) => {
    const ev = staffEvents(notes, total);
    const perMeasure = Array.from({ length: measures }, () => '');
    for (const e of ev) {
      let pos = e.s;
      let left = e.d;
      let first = true;
      while (left > 0) {
        const m = Math.floor(pos / measureLen);
        const inMeasure = Math.min(left, (m + 1) * measureLen - pos);
        const pieces = e.p.length ? splitDur(pos % measureLen, inMeasure, beatLen) : null;
        if (!e.p.length) {
          // rest: whole-measure rest when it fills the measure
          if (inMeasure === measureLen) {
            perMeasure[m] += `<note><rest measure="yes"/><duration>${measureLen}</duration><voice>${voice}</voice>${staff ? `<staff>${staff}</staff>` : ''}</note>`;
          } else {
            for (const sz of splitDur(pos % measureLen, inMeasure, beatLen)) perMeasure[m] += noteXml(null, sz, false, false, false, staff, voice);
          }
        } else {
          pieces.forEach((sz, i) => {
            const isLastPiece = i === pieces.length - 1 && left - inMeasure <= 0;
            const tieStop = !first;
            const tieStart = !isLastPiece;
            e.p.forEach((p, j) => { perMeasure[m] += noteXml(p, sz, j > 0, tieStart, tieStop, staff, voice); });
            first = false;
          });
        }
        pos += inMeasure; left -= inMeasure;
      }
    }
    return perMeasure;
  };

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  xml += `<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work>`;
  xml += '<identification><encoding><software>MusicStand MIDI import</software></encoding></identification><part-list>';
  for (const p of parts) xml += `<score-part id="${p.id}"><part-name>${esc(p.name)}</part-name></score-part>`;
  xml += '</part-list>';

  parts.forEach((p, pi) => {
    let staves;
    if (p.grand) {
      const up = p.notes.filter((n) => n.m >= 60);
      const down = p.notes.filter((n) => n.m < 60);
      staves = [renderStaff(up, 1, 1), renderStaff(down, 2, 5)];
    } else {
      staves = [renderStaff(p.notes, 0, 1)];
    }
    xml += `<part id="${p.id}">`;
    for (let m = 0; m < measures; m++) {
      xml += `<measure number="${m + 1}">`;
      if (m === 0) {
        xml += `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths></key><time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`;
        if (p.grand) xml += '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>';
        else xml += p.bass ? '<clef><sign>F</sign><line>4</line></clef>' : '<clef><sign>G</sign><line>2</line></clef>';
        xml += '</attributes>';
        if (pi === 0 && bpm) xml += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`;
      }
      xml += staves[0][m];
      if (staves[1]) xml += `<backup><duration>${measureLen}</duration></backup>` + staves[1][m];
      if (m === measures - 1) xml += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
      xml += '</measure>';
    }
    xml += '</part>';
  });
  xml += '</score-partwise>\n';
  return { xml, title };
}
