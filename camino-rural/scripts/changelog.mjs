import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const readEntries = raw => JSON.parse(raw.replace(/^\uFEFF/, ''));
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

function checkSharedHistory(entries) {
  // En una exportación sin Git se puede generar la página igualmente.
  try { execFileSync('git',['rev-parse','--verify','HEAD'],{stdio:'ignore'}); }
  catch { return; }
  const git = args => execFileSync('git',args,{encoding:'utf8'});
  const dirty = git(['status','--porcelain','--untracked-files=all']).trim();
  const baseline = dirty ? 'HEAD' : 'HEAD^';
  try { execFileSync('git',['cat-file','-e',baseline+':CHANGELOG.json'],{stdio:'ignore'}); }
  catch { return; } // Primera entrega que incorpora el historial.
  const previous = readEntries(git(['show',baseline+':CHANGELOG.json']));
  const added = entries.length - previous.length;
  if (added < 0 || JSON.stringify(entries.slice(added)) !== JSON.stringify(previous))
    throw Error('Conservá las entradas anteriores del changelog y agregá las nuevas al principio.');
  const affected = dirty || git(['diff','--name-only',baseline,'HEAD']);
  if (affected && !added) throw Error('Agregá una entrada al changelog para este cambio.');
}

export function renderChangelog(version) {
  const entries = readEntries(readFileSync('CHANGELOG.json','utf8'));
  if (!Array.isArray(entries) || entries[0]?.version !== version ||
      entries.some(entry => !/^\d+\.\d+\.\d+$/.test(entry.version) ||
        !Array.isArray(entry.changes) || !entry.changes.length ||
        entry.changes.some(line => typeof line !== 'string' || !line.trim())))
    throw Error('Revisá la versión y las descripciones de CHANGELOG.json.');
  checkSharedHistory(entries);
  const groups = new Map();
  for (const {version,changes} of entries) groups.set(version,[...(groups.get(version) || []),...changes]);
  const sections = [...groups].map(([v,changes]) => '<section><h2>v'+v+'</h2><ul>'+
    changes.map(line => '<li>'+escape(line)+'</li>').join('')+'</ul></section>').join('');
  return '<!doctype html><html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="darkreader-lock"><meta name="color-scheme" content="light"><link rel="icon" type="image/png" href="/enjambre-rural.png"><title>Changelog · Enjambre Rural</title><link rel="stylesheet" href="/theme.css"><style>body{margin:1.5rem auto;padding:0 1rem;max-width:52rem;font:1rem/1.5 system-ui;color:var(--text-primary);background:var(--surface)}h1,h2,a{color:var(--brand-green-hover)}li{margin:.35rem 0}</style><main><a href="/">Volver a Enjambre Rural · v'+version+'</a><h1>Changelog</h1>'+sections+'</main></html>';
}
