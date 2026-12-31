// Fort–Pettah Road Inventory web map
// Leaflet + Leaflet-Geoman for the map and editing; js/store.js for saving.
{
const C = window.APP_CONFIG;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const safeName = (n) => String(n || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'layer';

const S = {
  store: null, layers: [], feats: new Map(), groups: {}, lyr: new Map(),
  photoIndex: {}, settings: {}, sel: null, editing: null, drawLayer: null, recent: new Map()
};

// ---------------------------------------------------------------- UI helpers
let toastT;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 6000 : 2600);
}
function fail(e, what) { console.error(e); toast((what ? what + ': ' : '') + (e && e.message ? e.message : e), true); }

// Reusable dialog. buttons: [{v:'ok', label:'Save', cls:'primary'}]. Resolves with the button value.
function dialog(title, bodyHTML, buttons = [{ v: 'ok', label: 'OK', cls: 'primary' }], onOpen) {
  const d = $('#dlg');
  $('#dlgTitle').textContent = title;
  $('#dlgBody').innerHTML = bodyHTML;
  $('#dlgBtns').innerHTML = buttons.map((b) => `<button value="${esc(b.v)}" class="${esc(b.cls || '')}">${esc(b.label)}</button>`).join('');
  return new Promise((res) => {
    const done = () => { d.removeEventListener('close', done); res(d.returnValue || 'cancel'); };
    d.addEventListener('close', done);
    d.returnValue = '';
    d.showModal();
    if (onOpen) onOpen($('#dlgBody'));
  });
}
const confirmBox = (title, msg, ok = 'Delete', cls = 'danger') =>
  dialog(title, `<p>${esc(msg)}</p>`, [{ v: 'cancel', label: 'Cancel' }, { v: 'ok', label: ok, cls }]).then((v) => v === 'ok');

function pickFiles(accept, multiple = true) {
  return new Promise((res) => {
    const old = $('#filePick');
    const inp = old.cloneNode(); old.replaceWith(inp);
    inp.accept = accept; inp.multiple = multiple;
    inp.addEventListener('change', () => res([...inp.files]), { once: true });
    inp.click();
  });
}
function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------------------------------------------------------------- map
const map = L.map('map', { zoomControl: false }).setView(C.center, C.zoom);
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);
L.Icon.Default.imagePath = 'lib/images/';
map.pm.setGlobalOptions({ snappable: true, snapDistance: 14 });
map.pm.setLang('en');

const G = 'https://mt{s}.google.com/vt/lyrs=';
const gOpt = { subdomains: '0123', maxZoom: 22, maxNativeZoom: 21, attribution: 'Imagery © Google' };
const BASES = {
  'Google Hybrid': L.tileLayer(G + 'y&x={x}&y={y}&z={z}', gOpt),
  'Google Satellite': L.tileLayer(G + 's&x={x}&y={y}&z={z}', gOpt),
  'Google Streets': L.tileLayer(G + 'm&x={x}&y={y}&z={z}', { ...gOpt, attribution: 'Map © Google' }),
  'Esri World Imagery': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 22, maxNativeZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }),
  'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 22, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors' }),
  'Carto Light': L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', { subdomains: 'abcd', maxZoom: 22, maxNativeZoom: 20, attribution: '© OpenStreetMap © CARTO' }),
  'No basemap': L.layerGroup()
};
let base = null;
function setBase(name) {
  if (!BASES[name]) name = 'Google Hybrid';
  if (base) map.removeLayer(base);
  base = BASES[name].addTo(map); base.bringToBack && base.bringToBack();
  try { localStorage.setItem('webmap-basemap', name); } catch (e) { /* ignore */ }
}
$('#basemap').innerHTML = Object.keys(BASES).map((k) => `<option>${esc(k)}</option>`).join('');
let savedBase = C.defaultBasemap;
try { savedBase = localStorage.getItem('webmap-basemap') || savedBase; } catch (e) { /* ignore */ }
$('#basemap').value = BASES[savedBase] ? savedBase : 'Google Hybrid';
setBase($('#basemap').value);
$('#basemap').addEventListener('change', (e) => setBase(e.target.value));
map.on('zoomend', () => map.getContainer().classList.toggle('show-labels', map.getZoom() >= C.labelZoom));
map.on('click', () => { if (!S.drawLayer && !S.editing) closePanel(); });

// ---------------------------------------------------------------- styles & feature drawing
const layerById = (id) => S.layers.find((l) => l.id === id);
const ptStyle = (l) => ({ radius: +l.size || 6, color: '#ffffff', weight: 1.5, fillColor: l.color, fillOpacity: 0.95 });
const lnStyle = (l) => ({ color: l.color, weight: +l.size || 3, opacity: 0.95, fillColor: l.color, fillOpacity: 0.25 });
const isPointLayer = (l) => l.geom === 'point';

function labelOf(f, l) {
  const v = l && l.label_field ? f.props[l.label_field] : null;
  if (v !== null && v !== undefined && v !== '') return String(v);
  const first = l && l.fields[0] ? f.props[l.fields[0].name] : null;
  return first !== null && first !== undefined && first !== '' ? String(first) : 'Feature';
}

function makeLeaflet(f, l) {
  const g = f.geometry;
  if (!g || !g.type) return null;
  if (g.type === 'Point') return L.circleMarker([g.coordinates[1], g.coordinates[0]], ptStyle(l));
  if (g.type === 'LineString') return L.polyline(L.GeoJSON.coordsToLatLngs(g.coordinates, 0), lnStyle(l));
  if (g.type === 'MultiLineString') return L.polyline(L.GeoJSON.coordsToLatLngs(g.coordinates, 1), lnStyle(l));
  if (g.type === 'Polygon') return L.polygon(L.GeoJSON.coordsToLatLngs(g.coordinates, 1), lnStyle(l));
  if (g.type === 'MultiPolygon') return L.polygon(L.GeoJSON.coordsToLatLngs(g.coordinates, 2), lnStyle(l));
  if (g.type === 'MultiPoint' && g.coordinates.length) return L.circleMarker([g.coordinates[0][1], g.coordinates[0][0]], ptStyle(l));
  return null;
}

function drawFeature(f) {
  const old = S.lyr.get(f.id);
  if (old) { old.remove(); S.lyr.delete(f.id); }
  const l = layerById(f.layer_id);
  if (!l || f.deleted) return;
  const ll = makeLeaflet(f, l);
  if (!ll) return;
  ll.featureId = f.id;
  ll.on('click', (e) => { L.DomEvent.stopPropagation(e); if (!S.drawLayer) openFeature(f.id); });
  if (l.label_field && f.props[l.label_field] !== undefined && f.props[l.label_field] !== null && f.props[l.label_field] !== '') {
    ll.bindTooltip(esc(f.props[l.label_field]), { permanent: true, direction: isPointLayer(l) ? 'top' : 'center', className: 'lbl', offset: isPointLayer(l) ? [0, -6] : [0, 0] });
  }
  S.groups[l.id].addLayer(ll);
  S.lyr.set(f.id, ll);
  if (S.sel === f.id) highlight(f.id, true);
}

function buildLayer(l) {
  if (S.groups[l.id]) { S.groups[l.id].clearLayers(); map.removeLayer(S.groups[l.id]); }
  S.groups[l.id] = L.featureGroup();
  for (const f of S.feats.values()) if (f.layer_id === l.id) drawFeature(f);
  if (l.visible) S.groups[l.id].addTo(map);
}
function restack() {
  // first layer in the list draws on top
  [...S.layers].sort((a, b) => b.sort - a.sort).forEach((l) => { if (S.groups[l.id] && map.hasLayer(S.groups[l.id])) S.groups[l.id].bringToFront(); });
}
function highlight(id, on) {
  const ll = S.lyr.get(id);
  const f = S.feats.get(id);
  if (!ll || !f) return;
  const l = layerById(f.layer_id);
  if (!on) { ll.setStyle(isPointLayer(l) && ll instanceof L.CircleMarker ? ptStyle(l) : lnStyle(l)); return; }
  if (ll instanceof L.CircleMarker) ll.setStyle({ color: '#000', weight: 3, radius: (+l.size || 6) + 3 });
  else ll.setStyle({ color: '#00e5ff', weight: (+l.size || 3) + 3 });
  ll.bringToFront && ll.bringToFront();
}

// ---------------------------------------------------------------- layer panel
function countOf(id) { let n = 0; for (const f of S.feats.values()) if (f.layer_id === id && !f.deleted) n++; return n; }

function renderLayers() {
  S.layers.sort((a, b) => a.sort - b.sort);
  $('#layerList').innerHTML = S.layers.map((l) => `
    <li data-id="${esc(l.id)}">
      <div class="top">
        <input type="checkbox" class="vis" ${l.visible ? 'checked' : ''} aria-label="Show ${esc(l.name)}">
        <input type="color" class="col" value="${esc(l.color)}" aria-label="Colour of ${esc(l.name)}">
        <span class="nm" title="${esc(l.name)}">${esc(l.name)}</span>
        <span class="ct">${countOf(l.id)}</span>
      </div>
      <div class="acts">
        <button data-a="add">+ ${l.geom === 'point' ? 'Point' : l.geom === 'line' ? 'Line' : 'Shape'}</button>
        <button data-a="zoom">Zoom</button>
        <button data-a="up" aria-label="Move up">↑</button>
        <button data-a="down" aria-label="Move down">↓</button>
        <button data-a="set">Settings</button>
      </div>
    </li>`).join('');
  let feats = 0; for (const f of S.feats.values()) if (!f.deleted) feats++;
  $('#stats').textContent = `${S.layers.length} layers · ${feats} features · ${Object.keys(S.photoIndex).length} photos indexed`;
}

$('#layerList').addEventListener('change', async (e) => {
  const li = e.target.closest('li'); if (!li) return;
  const l = layerById(li.dataset.id);
  if (e.target.classList.contains('vis')) {
    l.visible = e.target.checked;
    if (l.visible) { S.groups[l.id].addTo(map); restack(); } else map.removeLayer(S.groups[l.id]);
    saveLayer(l);
  }
  if (e.target.classList.contains('col')) { l.color = e.target.value; buildLayer(l); restack(); saveLayer(l); }
});
$('#layerList').addEventListener('input', (e) => {
  if (!e.target.classList.contains('col')) return;
  const l = layerById(e.target.closest('li').dataset.id);
  l.color = e.target.value;
  S.groups[l.id].eachLayer((ll) => ll.setStyle(ll instanceof L.CircleMarker ? { fillColor: l.color } : { color: l.color, fillColor: l.color }));
});
$('#layerList').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const l = layerById(b.closest('li').dataset.id);
  const a = b.dataset.a;
  if (a === 'zoom') { const bd = S.groups[l.id].getBounds(); if (bd.isValid()) map.fitBounds(bd, { padding: [30, 30], maxZoom: 19 }); else toast('This layer has no features yet'); }
  if (a === 'up' || a === 'down') {
    const i = S.layers.indexOf(l), j = a === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= S.layers.length) return;
    [S.layers[i], S.layers[j]] = [S.layers[j], S.layers[i]];
    S.layers.forEach((x, k) => { x.sort = k; });
    renderLayers(); restack();
    for (const x of [S.layers[i], S.layers[j]]) saveLayer(x);
  }
  if (a === 'set') layerSettings(l);
  if (a === 'add') startDraw(l);
});

async function saveLayer(l) {
  try { await S.store.upsertLayer(l); mark(l.id); } catch (e) { fail(e, 'Layer not saved'); }
}

// ---------------------------------------------------------------- layer settings dialog
async function layerSettings(l) {
  const fieldRows = () => l.fields.map((f, i) => `<tr data-i="${i}"><td><code>${esc(f.name)}</code></td>
     <td><input type="text" class="alias" value="${esc(f.alias)}" aria-label="Heading for ${esc(f.name)}"></td>
     <td><button type="button" class="small danger rmf">Remove</button></td></tr>`).join('');
  const body = `
    <div class="f"><label class="lab" for="lsName">Layer name</label><input id="lsName" type="text" value="${esc(l.name)}"></div>
    <div class="f" style="display:flex;gap:10px">
      <div style="flex:1"><label class="lab" for="lsColor">Colour</label><input id="lsColor" type="color" value="${esc(l.color)}" style="width:100%;height:38px"></div>
      <div style="flex:1"><label class="lab" for="lsSize">${l.geom === 'point' ? 'Point size' : 'Line width'}</label><input id="lsSize" type="number" min="1" max="30" value="${esc(l.size)}"></div>
    </div>
    <div class="f"><label class="lab" for="lsLabel">Label on map</label>
      <select id="lsLabel"><option value="">No label</option>${l.fields.map((f) => `<option value="${esc(f.name)}" ${f.name === l.label_field ? 'selected' : ''}>${esc(f.alias)}</option>`).join('')}</select></div>
    <div class="f"><span class="lab">Fields that hold photo file names</span>
      <div class="chips">${l.fields.map((f) => `<label><input type="checkbox" class="pf" value="${esc(f.name)}" ${l.photo_fields.includes(f.name) ? 'checked' : ''}>${esc(f.alias)}</label>`).join('') || '<span class="muted">No fields</span>'}</div></div>
    <div class="f"><label><input type="checkbox" id="lsSk" ${l.sketches ? 'checked' : ''}> Allow sketch attachments (images or PDF) on each feature</label></div>
    <div class="f"><span class="lab">Fields (rename the heading shown, remove, or add)</span>
      <table class="tbl"><tbody id="lsFields">${fieldRows()}</tbody></table>
      <div class="add-row"><input id="lsNewField" type="text" placeholder="New field name"><button type="button" id="lsAddField">Add field</button></div></div>
    <div class="f"><span class="lab">Export this layer</span>
      <div class="add-row"><button type="button" id="lsGeo">GeoJSON</button><button type="button" id="lsCsv">CSV</button></div></div>`;
  const fieldsCopy = l.fields.map((f) => ({ ...f }));
  const v = await dialog('Layer settings', body,
    [{ v: 'delete', label: 'Delete layer', cls: 'danger' }, { v: 'cancel', label: 'Cancel' }, { v: 'ok', label: 'Save', cls: 'primary' }],
    (el) => {
      el.addEventListener('click', (e) => {
        if (e.target.classList.contains('rmf')) { const i = +e.target.closest('tr').dataset.i; l.fields.splice(i, 1); $('#lsFields').innerHTML = fieldRows(); }
        if (e.target.id === 'lsAddField') {
          const n = $('#lsNewField').value.trim();
          if (!n) return;
          if (l.fields.some((f) => f.name === n)) { toast('That field already exists'); return; }
          l.fields.push({ name: n, alias: n }); $('#lsNewField').value = ''; $('#lsFields').innerHTML = fieldRows();
        }
        if (e.target.id === 'lsGeo') exportLayer(l, 'geojson');
        if (e.target.id === 'lsCsv') exportLayer(l, 'csv');
      });
      el.addEventListener('input', (e) => {
        if (e.target.classList.contains('alias')) l.fields[+e.target.closest('tr').dataset.i].alias = e.target.value;
      });
    });
  if (v === 'delete') {
    l.fields = fieldsCopy;
    if (await confirmBox('Delete layer', `Delete "${l.name}" and all ${countOf(l.id)} of its features, photos uploaded to it and sketches? Download a backup first if you may need it.`)) deleteLayer(l);
    return;
  }
  if (v !== 'ok') { l.fields = fieldsCopy; return; }
  l.name = $('#lsName').value.trim() || l.name;
  l.color = $('#lsColor').value;
  l.size = Math.max(1, Math.min(30, +$('#lsSize').value || l.size));
  l.label_field = $('#lsLabel').value || null;
  l.photo_fields = $$('.pf:checked').map((x) => x.value).filter((n) => l.fields.some((f) => f.name === n));
  l.sketches = $('#lsSk').checked;
  if (l.label_field && !l.fields.some((f) => f.name === l.label_field)) l.label_field = null;
  buildLayer(l); restack(); renderLayers(); saveLayer(l);
  if (S.sel) { const f = S.feats.get(S.sel); if (f && f.layer_id === l.id) openFeature(f.id); }
}

async function deleteLayer(l) {
  try {
    const fs = [...S.feats.values()].filter((f) => f.layer_id === l.id);
    for (const f of fs) await removeFeatureFiles(f);
    await S.store.deleteLayer(l.id);
    fs.forEach((f) => { S.feats.delete(f.id); S.lyr.delete(f.id); });
    if (S.groups[l.id]) { map.removeLayer(S.groups[l.id]); delete S.groups[l.id]; }
    S.layers = S.layers.filter((x) => x !== l);
    if (S.sel && !S.feats.has(S.sel)) closePanel();
    renderLayers(); toast(`Deleted layer ${l.name}`);
  } catch (e) { fail(e, 'Could not delete layer'); }
}

// ---------------------------------------------------------------- export / backup
function featureGeoJSON(f, l) {
  const props = {};
  for (const fd of l.fields) props[fd.alias || fd.name] = f.props[fd.name] ?? null;
  return { type: 'Feature', id: f.id, geometry: f.geometry, properties: props };
}
function csvCell(v) { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function exportLayer(l, kind) {
  const fs = [...S.feats.values()].filter((f) => f.layer_id === l.id && !f.deleted);
  const name = slug(l.name);
  if (kind === 'geojson') {
    download(name + '.geojson', JSON.stringify({ type: 'FeatureCollection', name: l.name, features: fs.map((f) => featureGeoJSON(f, l)) }), 'application/geo+json');
    return;
  }
  const head = l.fields.map((f) => f.alias || f.name);
  const pt = l.geom === 'point';
  const rows = [[...head, ...(pt ? ['latitude', 'longitude'] : ['geometry_geojson'])].map(csvCell).join(',')];
  for (const f of fs) {
    const vals = l.fields.map((fd) => f.props[fd.name]);
    if (pt && f.geometry && f.geometry.type === 'Point') vals.push(f.geometry.coordinates[1], f.geometry.coordinates[0]);
    else vals.push(JSON.stringify(f.geometry));
    rows.push(vals.map(csvCell).join(','));
  }
  download(name + '.csv', '\ufeff' + rows.join('\r\n'), 'text/csv');
}
$('#btnBackup').addEventListener('click', () => {
  const day = new Date();
  const d = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  download(`road-inventory-backup-${d}.json`, JSON.stringify({ app: 'road-inventory-webmap', version: 1, exported: new Date().toISOString(), layers: S.layers, features: [...S.feats.values()], settings: { photo_index: S.settings.photo_index || {} } }));
  toast('Backup downloaded (uploaded photo and sketch files stay in storage)');
});
$('#btnRestore').addEventListener('click', async () => {
  const [file] = await pickFiles('.json,application/json', false);
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.layers) || !Array.isArray(data.features)) throw new Error('This is not a backup file from this map');
    if (!await confirmBox('Restore backup', `Restore ${data.layers.length} layers and ${data.features.length} features? Layers and features with the same IDs are replaced; anything added since stays.`, 'Restore', 'primary')) return;
    await S.store.importData(data.layers, data.features);
    if (data.settings && data.settings.photo_index) await S.store.setSetting('photo_index', data.settings.photo_index);
    await reloadAll(); toast('Backup restored');
  } catch (e) { fail(e, 'Restore failed'); }
});

// ---------------------------------------------------------------- add layer (new or import)
$('#btnAddLayer').addEventListener('click', addLayerDialog);
async function addLayerDialog() {
  const body = `
    <div class="tabs"><button type="button" data-t="new" aria-pressed="true">New empty layer</button><button type="button" data-t="imp" aria-pressed="false">Import a file</button></div>
    <div id="tNew">
      <div class="f"><label class="lab" for="nlName">Layer name</label><input id="nlName" type="text" placeholder="e.g. Street lights"></div>
      <div class="f"><label class="lab" for="nlGeom">Type</label><select id="nlGeom"><option value="point">Points</option><option value="line">Lines</option><option value="polygon">Areas</option></select></div>
      <div class="f"><label class="lab" for="nlFields">Fields (comma separated)</label><input id="nlFields" type="text" placeholder="name, type, condition, remarks"></div>
    </div>
    <div id="tImp" hidden>
      <p class="muted">GeoJSON (.geojson/.json), a zipped shapefile (.zip with .shp, .dbf, .shx and .prj), or a CSV with latitude and longitude columns.</p>
      <div class="f"><input id="nlFile" type="file" accept=".geojson,.json,.zip,.csv"></div>
      <div class="f"><label class="lab" for="nlImpName">Layer name (optional)</label><input id="nlImpName" type="text"></div>
    </div>`;
  let tab = 'new';
  const v = await dialog('Add layer', body, [{ v: 'cancel', label: 'Cancel' }, { v: 'ok', label: 'Add layer', cls: 'primary' }], (el) => {
    el.addEventListener('click', (e) => {
      const t = e.target.closest('[data-t]'); if (!t) return;
      tab = t.dataset.t;
      $$('[data-t]', el).forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
      $('#tNew').hidden = tab !== 'new'; $('#tImp').hidden = tab !== 'imp';
    });
  });
  if (v !== 'ok') return;
  try {
    if (tab === 'new') {
      const name = $('#nlName').value.trim();
      if (!name) { toast('Give the layer a name', true); return; }
      const fields = $('#nlFields').value.split(',').map((s) => s.trim()).filter(Boolean);
      const l = newLayerConfig(name, $('#nlGeom').value, fields.length ? fields : ['name', 'remarks']);
      await S.store.importData([l], []);
      S.layers.push(l); buildLayer(l); renderLayers(); toast(`Added layer ${name}`);
    } else {
      const file = $('#nlFile').files[0];
      if (!file) { toast('Choose a file to import', true); return; }
      await importFile(file, $('#nlImpName').value.trim());
    }
  } catch (e) { fail(e, 'Could not add layer'); }
}
function newLayerConfig(name, geom, fieldNames) {
  let id = slug(name), n = 2;
  while (layerById(id)) id = slug(name) + '-' + n++;
  const palette = ['#e63946', '#2f80ed', '#27ae60', '#f2994a', '#9b51e0', '#00b8a9', '#f5c518', '#eb5757', '#56ccf2'];
  return {
    id, name, geom, color: palette[S.layers.length % palette.length], size: geom === 'point' ? 6 : 3, visible: true,
    sort: S.layers.length ? Math.max(...S.layers.map((l) => l.sort)) + 1 : 0, label_field: null,
    photo_fields: fieldNames.filter((f) => /photo|image|picture/i.test(f)), sketches: false,
    fields: fieldNames.map((f) => ({ name: f, alias: f }))
  };
}
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}
async function importFile(file, nameHint) {
  const base = nameHint || file.name.replace(/\.[^.]+$/, '');
  let collections = [];
  if (/\.zip$/i.test(file.name)) {
    if (!window.shp) throw new Error('Shapefile reader did not load');
    const out = await window.shp(await file.arrayBuffer());
    collections = (Array.isArray(out) ? out : [out]).map((fc, i, arr) => ({ name: arr.length > 1 ? (fc.fileName || base + ' ' + (i + 1)).split('/').pop() : base, fc }));
  } else if (/\.csv$/i.test(file.name)) {
    const rows = parseCSV((await file.text()).replace(/^\ufeff/, ''));
    const head = rows.shift().map((h) => h.trim());
    const la = head.findIndex((h) => /^(lat|latitude|y|_?.*latitude)$/i.test(h));
    const lo = head.findIndex((h) => /^(lon|lng|long|longitude|x|_?.*longitude)$/i.test(h));
    if (la < 0 || lo < 0) throw new Error('The CSV needs latitude and longitude columns');
    const feats = rows.map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [parseFloat(r[lo]), parseFloat(r[la])] }, properties: Object.fromEntries(head.map((h, i) => [h, r[i] === undefined || r[i] === '' || r[i] === 'n/a' ? null : r[i]])) }))
      .filter((f) => isFinite(f.geometry.coordinates[0]) && isFinite(f.geometry.coordinates[1]));
    collections = [{ name: base, fc: { type: 'FeatureCollection', features: feats } }];
  } else {
    const gj = JSON.parse(await file.text());
    collections = [{ name: base, fc: gj.type === 'FeatureCollection' ? gj : { type: 'FeatureCollection', features: [gj] } }];
  }
  for (const { name, fc } of collections) {
    const feats = (fc.features || []).filter((f) => f && f.geometry);
    if (!feats.length) { toast(`${name}: no features with locations`, true); continue; }
    const t = feats[0].geometry.type;
    const geom = /Point/.test(t) ? 'point' : /Line/.test(t) ? 'line' : 'polygon';
    const keys = []; for (const f of feats) for (const k of Object.keys(f.properties || {})) if (!keys.includes(k)) keys.push(k);
    const l = newLayerConfig(name, geom, keys);
    const rows = feats.map((f) => ({ id: uid(), layer_id: l.id, geometry: f.geometry, props: f.properties || {}, photos: [], sketches: [], deleted: false }));
    await S.store.importData([l], rows);
    S.layers.push(l); rows.forEach((r) => S.feats.set(r.id, r)); buildLayer(l);
    const bd = S.groups[l.id].getBounds(); if (bd.isValid()) map.fitBounds(bd, { padding: [30, 30], maxZoom: 18 });
    toast(`Imported ${rows.length} features into ${name}`);
  }
  renderLayers(); restack();
}

// ---------------------------------------------------------------- drawing new features
function startDraw(l) {
  stopEdit(); cancelDraw();
  if (!l.visible) { l.visible = true; S.groups[l.id].addTo(map); renderLayers(); }
  S.drawLayer = l;
  const shape = l.geom === 'point' ? 'CircleMarker' : l.geom === 'line' ? 'Line' : 'Polygon';
  map.pm.enableDraw(shape, { templineStyle: { color: l.color }, hintlineStyle: { color: l.color, dashArray: '5,5' }, pathOptions: lnStyle(l), markerStyle: ptStyle(l), continueDrawing: false });
  const h = $('#drawHint');
  h.innerHTML = `<span>${l.geom === 'point' ? 'Click the map to place a point' : 'Click to add vertices, click the last one to finish'} in <b>${esc(l.name)}</b></span><button type="button">Cancel</button>`;
  h.hidden = false;
  $('button', h).onclick = cancelDraw;
  if (window.innerWidth <= 820) document.body.classList.remove('side-open');
}
function cancelDraw() {
  if (map.pm.globalDrawModeEnabled()) map.pm.disableDraw();
  S.drawLayer = null; $('#drawHint').hidden = true;
}
map.on('pm:create', async (e) => {
  const l = S.drawLayer;
  const geometry = e.layer.toGeoJSON().geometry;
  e.layer.remove();
  cancelDraw();
  if (!l) return;
  const props = {}; l.fields.forEach((fd) => { props[fd.name] = null; });
  const f = { id: uid(), layer_id: l.id, geometry, props, photos: [], sketches: [], deleted: false };
  try {
    await S.store.insertFeature(f); mark(f.id);
    S.feats.set(f.id, f); drawFeature(f); renderLayers(); openFeature(f.id);
    toast('Added — fill in its details');
  } catch (err) { fail(err, 'Not saved'); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('#dlg').open || !$('#lightbox').hidden) return;
  if (S.drawLayer) cancelDraw(); else if (S.editing) stopEdit();
});

// ---------------------------------------------------------------- feature panel
function closePanel() {
  stopEdit();
  if (S.sel) highlight(S.sel, false);
  S.sel = null; $('#panel').hidden = true; $('#panel').innerHTML = '';
  setTimeout(() => map.invalidateSize(), 50);
}

async function openFeature(id) {
  const f = S.feats.get(id); if (!f) return;
  const l = layerById(f.layer_id); if (!l) return;
  if (S.editing && S.editing !== id) stopEdit();
  if (S.sel && S.sel !== id) highlight(S.sel, false);
  S.sel = id; highlight(id, true);
  const p = $('#panel');
  const wasHidden = p.hidden;
  const localNote = S.store.mode === 'local' ? '<p class="muted">Uploaded files stay in this browser only. For files everyone should see, put them in the Drive photo folder and link them by name.</p>' : '';
  const fieldsHTML = l.fields.map((fd, i) => {
    const v = f.props[fd.name];
    const s = v === null || v === undefined ? '' : String(v);
    const long = s.length > 60 || /remark|comment|note|descr/i.test(fd.name);
    const inp = long ? `<textarea id="fv${i}" data-k="${esc(fd.name)}" rows="3">${esc(s)}</textarea>` : `<input id="fv${i}" type="text" data-k="${esc(fd.name)}" value="${esc(s)}">`;
    return `<div><label for="fv${i}">${esc(fd.alias || fd.name)}</label>${inp}</div>`;
  }).join('') || '<p class="muted">This layer has no fields yet. Add some in the layer settings.</p>';
  const g = f.geometry;
  let loc = '';
  if (g && g.type === 'Point') loc = `<div class="kv"><span>Latitude</span><span>${g.coordinates[1].toFixed(6)}</span><span>Longitude</span><span>${g.coordinates[0].toFixed(6)}</span></div>`;
  else if (S.lyr.get(id)) loc = `<div class="kv"><span>Length</span><span>${lengthOf(S.lyr.get(id))}</span></div>`;
  p.innerHTML = `
    <header>
      <div class="t"><div class="ly"><span class="sw-line" style="background:${esc(l.color)}"></span>${esc(l.name)}</div>
      <div class="nm">${esc(labelOf(f, l))}</div></div>
      <button class="icon" id="pClose" aria-label="Close">✕</button>
    </header>
    <section><h4>Attributes</h4><div class="fields" id="pFields">${fieldsHTML}</div>
      <div class="save-row"><button class="primary" id="pSave" disabled>Save changes</button><button id="pUndo" disabled>Undo</button></div></section>
    <section><h4>Photos <span class="muted" id="phCount"></span></h4><div class="gallery" id="pPhotos"><span class="muted">Loading…</span></div>
      <div class="add-row"><button id="pAddPhoto">Add photo</button></div>
      <div class="add-row"><input type="text" id="pLinkName" list="photoNames" placeholder="Link a photo in Drive by file name"><button id="pLink">Link</button></div>
      <datalist id="photoNames"></datalist>${localNote}</section>
    ${l.sketches ? `<section><h4>Junction sketches <span class="muted" id="skCount"></span></h4><div class="gallery" id="pSketches"></div>
      <div class="add-row"><button id="pAddSketch">Upload sketch</button><span class="muted">Images or PDF</span></div>
      <div class="add-row"><input type="text" id="pSkName" list="photoNames" placeholder="Link a sketch in Drive by file name"><button id="pSkLink">Link</button></div>
      ${localNote}</section>` : ''}
    <section><h4>Location</h4>${loc}
      <div class="add-row"><button id="pEdit">${l.geom === 'point' ? 'Move point' : 'Edit shape'}</button><button id="pZoom">Zoom to</button></div></section>
    <section><button class="danger" id="pDelete">Delete this feature</button></section>`;
  p.hidden = false;
  if (wasHidden) setTimeout(() => map.invalidateSize(), 50);
  $('#pClose').onclick = closePanel;
  $('#pZoom').onclick = () => zoomTo(id);
  $('#pEdit').onclick = () => (S.editing === id ? stopEdit() : startEdit(id));
  $('#pDelete').onclick = () => softDelete(id);
  // attributes
  const dirty = () => { $('#pSave').disabled = false; $('#pUndo').disabled = false; };
  $('#pFields').addEventListener('input', dirty);
  $('#pUndo').onclick = () => openFeature(id);
  $('#pSave').onclick = () => saveAttributes(id);
  // photos
  renderPhotos(f, l);
  $('#pAddPhoto').onclick = () => addFiles(id, 'photos');
  $('#pLink').onclick = () => linkPhoto(id);
  $('#pLinkName').addEventListener('focus', fillPhotoNames, { once: true });
  $('#pSkName') && $('#pSkName').addEventListener('focus', fillPhotoNames, { once: true });
  if (l.sketches) { renderSketches(f); $('#pAddSketch').onclick = () => addFiles(id, 'sketches'); $('#pSkLink').onclick = () => linkSketch(id); }
}
function fillPhotoNames() {
  const used = new Set();
  for (const f of S.feats.values()) { const l = layerById(f.layer_id); if (l) for (const n of photoNamesOf(f, l)) used.add(n); }
  $('#photoNames').innerHTML = Object.keys(S.photoIndex).filter((n) => !used.has(n)).slice(0, 3000).map((n) => `<option value="${esc(n)}">`).join('');
}
function lengthOf(ll) {
  let m = 0;
  const walk = (a) => { if (!a.length) return; if (Array.isArray(a[0])) a.forEach(walk); else for (let i = 1; i < a.length; i++) m += a[i - 1].distanceTo(a[i]); };
  if (ll.getLatLngs) walk(ll.getLatLngs());
  return m ? `${m.toFixed(1)} m` : '—';
}
function zoomTo(id) {
  const ll = S.lyr.get(id); if (!ll) return;
  // on phones the details sheet covers the lower part of the map, so keep the feature above it
  const pad = window.innerWidth <= 820 && !$('#panel').hidden ? $('#panel').offsetHeight : 0;
  if (ll.getBounds) map.fitBounds(ll.getBounds(), { paddingTopLeft: [60, 60], paddingBottomRight: [60, 60 + pad], maxZoom: 19 });
  else {
    const z = Math.max(map.getZoom(), 19);
    const pt = map.project(ll.getLatLng(), z).add([0, pad / 2]);
    map.setView(map.unproject(pt, z), z);
  }
}

async function saveAttributes(id) {
  const f = S.feats.get(id), l = layerById(f.layer_id);
  const props = { ...f.props };
  $$('#pFields [data-k]').forEach((el) => {
    const k = el.dataset.k, raw = el.value.trim(), old = f.props[k];
    let v = raw === '' ? null : raw;
    const numericField = typeof old === 'number' || (old === null || old === undefined) && fieldIsNumeric(l, k);
    if (v !== null && numericField && /^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
    if (v !== null && (old === true || old === false) && /^(true|false)$/i.test(v)) v = /^true$/i.test(v);
    props[k] = v;
  });
  try {
    await S.store.updateFeature(id, { props }); mark(id);
    f.props = props; drawFeature(f); openFeature(id); toast('Saved');
  } catch (e) { fail(e, 'Not saved'); }
}
function fieldIsNumeric(l, k) {
  let seen = 0;
  for (const f of S.feats.values()) {
    if (f.layer_id !== l.id) continue;
    const v = f.props[k];
    if (v === null || v === undefined) continue;
    if (typeof v !== 'number') return false;
    if (++seen > 5) break;
  }
  return seen > 0;
}

// ---------------------------------------------------------------- geometry edit
function startEdit(id) {
  stopEdit();
  const ll = S.lyr.get(id); if (!ll) return;
  S.editing = id;
  ll.pm.enable({ draggable: true, allowSelfIntersection: true, snappable: true });
  if (ll instanceof L.CircleMarker) ll.pm.enableLayerDrag && ll.pm.enableLayerDrag();
  const save = () => saveGeometry(id);
  ll.on('pm:edit pm:dragend', save);
  ll._webmapSave = save;
  $('#pEdit') && ($('#pEdit').textContent = 'Done editing');
  const h = $('#drawHint');
  h.innerHTML = `<span>${ll instanceof L.CircleMarker ? 'Drag the point to its new place' : 'Drag vertices; click a vertex to remove it'}</span><button type="button">Done</button>`;
  h.hidden = false; $('button', h).onclick = stopEdit;
}
function stopEdit() {
  if (!S.editing) return;
  const ll = S.lyr.get(S.editing);
  if (ll) { ll.pm.disable(); ll.pm.disableLayerDrag && ll.pm.disableLayerDrag(); if (ll._webmapSave) ll.off('pm:edit pm:dragend', ll._webmapSave); }
  S.editing = null;
  $('#drawHint').hidden = true;
  $('#pEdit') && ($('#pEdit').textContent = S.sel && layerById(S.feats.get(S.sel).layer_id).geom === 'point' ? 'Move point' : 'Edit shape');
}
let geoT = {};
function saveGeometry(id) {
  clearTimeout(geoT[id]);
  geoT[id] = setTimeout(async () => {
    const ll = S.lyr.get(id), f = S.feats.get(id);
    if (!ll || !f) return;
    let geometry = ll.toGeoJSON().geometry;
    if (geometry.type === 'Point') geometry.coordinates = geometry.coordinates.map((c) => +c.toFixed(7));
    try { await S.store.updateFeature(id, { geometry }); mark(id); f.geometry = geometry; toast('Location saved'); }
    catch (e) { fail(e, 'Location not saved'); }
  }, 400);
}

// ---------------------------------------------------------------- delete / restore
async function softDelete(id) {
  const f = S.feats.get(id), l = layerById(f.layer_id);
  if (!await confirmBox('Delete feature', `Delete "${labelOf(f, l)}" from ${l.name}? You can restore it later from Deleted features.`)) return;
  try {
    await S.store.updateFeature(id, { deleted: true }); mark(id);
    f.deleted = true; closePanel(); drawFeature(f); renderLayers(); toast('Deleted');
  } catch (e) { fail(e, 'Not deleted'); }
}
$('#btnDeleted').addEventListener('click', async () => {
  const del = [...S.feats.values()].filter((f) => f.deleted);
  const body = del.length ? `<ul class="list">${del.map((f) => { const l = layerById(f.layer_id); return `<li data-id="${esc(f.id)}"><span>${esc(l ? l.name : f.layer_id)} · ${esc(labelOf(f, l))}</span><button type="button" class="small rs">Restore</button><button type="button" class="small danger pg">Delete for good</button></li>`; }).join('')}</ul>`
    : '<p class="muted">Nothing has been deleted.</p>';
  await dialog('Deleted features', body, [{ v: 'ok', label: 'Close' }], (el) => {
    el.addEventListener('click', async (e) => {
      const li = e.target.closest('li'); if (!li || !e.target.matches('button')) return;
      const f = S.feats.get(li.dataset.id);
      try {
        if (e.target.classList.contains('rs')) { await S.store.updateFeature(f.id, { deleted: false }); f.deleted = false; drawFeature(f); }
        else { await removeFeatureFiles(f); await S.store.purgeFeature(f.id); S.feats.delete(f.id); }
        mark(f.id); li.remove(); renderLayers();
      } catch (err) { fail(err); }
    });
  });
});
async function removeFeatureFiles(f) {
  for (const x of [...(f.photos || []), ...(f.sketches || [])]) if (x.path) { try { await S.store.removeFile(x.path); } catch (e) { /* keep going */ } }
}

// ---------------------------------------------------------------- photos & sketches
function photoNamesOf(f, l) {
  const out = [];
  for (const k of l.photo_fields || []) { const v = f.props[k]; if (v !== null && v !== undefined && String(v).trim()) out.push(String(v).trim()); }
  for (const p of f.photos || []) if (!p.path && p.name) out.push(p.name);
  return out;
}
function urlForName(name) {
  const id = S.photoIndex[name];
  if (id) return { thumb: `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w400`, big: `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w2000`, open: `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, alt: `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w2000` };
  if (C.photoBaseUrl) { const u = C.photoBaseUrl.replace(/\/?$/, '/') + encodeURIComponent(name); return { thumb: u, big: u, open: u }; }
  return null;
}
async function photoItems(f, l) {
  const items = [];
  for (const k of l.photo_fields || []) {
    const v = f.props[k];
    if (v === null || v === undefined || !String(v).trim()) continue;
    const name = String(v).trim();
    const fd = l.fields.find((x) => x.name === k);
    items.push({ name, from: fd ? fd.alias : k, urls: urlForName(name), remove: { type: 'field', key: k } });
  }
  for (let i = 0; i < (f.photos || []).length; i++) {
    const p = f.photos[i];
    if (p.path) { const u = await S.store.fileUrl(p.path); items.push({ name: p.name, from: 'Uploaded', urls: u ? { thumb: u, big: u, open: u } : null, remove: { type: 'upload', i } }); }
    else items.push({ name: p.name, from: 'Linked', urls: urlForName(p.name), remove: { type: 'link', i } });
  }
  return items;
}
async function renderPhotos(f, l) {
  const box = $('#pPhotos'); if (!box) return;
  const items = await photoItems(f, l);
  if (S.sel !== f.id || !$('#pPhotos')) return;
  $('#phCount').textContent = items.length ? String(items.length) : '';
  box.innerHTML = items.length ? items.map((it, i) => it.urls
    ? `<div class="ph" data-i="${i}"><img src="${esc(it.urls.thumb)}" alt="${esc(it.name)}" loading="lazy" referrerpolicy="no-referrer"><div class="cap" title="${esc(it.from)}: ${esc(it.name)}">${esc(it.from)}</div><button class="rm" data-i="${i}" aria-label="Remove photo">Remove</button></div>`
    : `<div class="ph missing" data-i="${i}"><div class="miss">Not found in photo index:<br>${esc(it.name)}</div><div class="cap">${esc(it.from)}</div><button class="rm" data-i="${i}" aria-label="Remove photo">Remove</button></div>`).join('')
    : '<span class="muted">No photos yet.</span>';
  $$('img', box).forEach((img) => {
    img.addEventListener('error', () => {
      const it = items[+img.closest('.ph').dataset.i];
      if (it.urls && it.urls.alt && img.src !== it.urls.alt) { img.src = it.urls.alt; return; }
      img.replaceWith(Object.assign(document.createElement('div'), { className: 'miss', textContent: 'Photo could not load (check Drive sharing): ' + it.name }));
    });
    img.addEventListener('click', () => {
      const withUrl = items.filter((x) => x.urls);
      openLightbox(withUrl, withUrl.indexOf(items[+img.closest('.ph').dataset.i]));
    });
  });
  $$('.rm', box).forEach((b) => b.addEventListener('click', () => removePhoto(f.id, items[+b.dataset.i])));
}
async function removePhoto(id, it) {
  const f = S.feats.get(id), l = layerById(f.layer_id);
  const msg = it.remove.type === 'upload' ? `Remove the uploaded photo "${it.name}"? The file is deleted from storage.` : `Unlink "${it.name}" from this feature? The original file in Google Drive is not touched.`;
  if (!await confirmBox('Remove photo', msg, 'Remove')) return;
  try {
    if (it.remove.type === 'field') {
      const props = { ...f.props, [it.remove.key]: null };
      await S.store.updateFeature(id, { props }); f.props = props;
    } else {
      const photos = [...f.photos]; const [gone] = photos.splice(it.remove.i, 1);
      await S.store.updateFeature(id, { photos }); f.photos = photos;
      if (gone && gone.path) await S.store.removeFile(gone.path);
    }
    mark(id); openFeature(id); toast('Photo removed');
  } catch (e) { fail(e, 'Not removed'); }
}
async function linkPhoto(id) {
  const name = $('#pLinkName').value.trim(); if (!name) return;
  const f = S.feats.get(id);
  if (!S.photoIndex[name] && !C.photoBaseUrl && !await confirmBox('Photo not in index', `"${name}" is not in the photo index yet. Link it anyway? It will show once the index includes it.`, 'Link anyway', 'primary')) return;
  const photos = [...(f.photos || []), { name }];
  try { await S.store.updateFeature(id, { photos }); mark(id); f.photos = photos; openFeature(id); toast('Photo linked'); }
  catch (e) { fail(e, 'Not linked'); }
}
async function shrinkImage(file, max = 2000) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (s === 1 && file.size < 1.5e6) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return b ? new File([b], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch (e) { return file; }
}
async function addFiles(id, kind) {
  const files = await pickFiles(kind === 'photos' ? 'image/*' : 'image/*,application/pdf');
  if (!files.length) return;
  const f = S.feats.get(id);
  const list = [...(f[kind] || [])];
  let ok = 0;
  for (const file of files) {
    try {
      toast(`Uploading ${file.name}…`);
      const up = kind === 'photos' ? await shrinkImage(file) : file;
      const path = `${kind}/${safeName(f.layer_id)}/${safeName(id)}/${Date.now()}-${safeName(up.name)}`;
      await S.store.uploadFile(up, path);
      list.push({ path, name: file.name, type: up.type, size: up.size, added: new Date().toISOString() });
      ok++;
    } catch (e) { fail(e, `${file.name} not uploaded`); }
  }
  if (!ok) return;
  try { await S.store.updateFeature(id, { [kind]: list }); mark(id); f[kind] = list; toast(`${ok} file${ok > 1 ? 's' : ''} added`); if (S.sel === id) openFeature(id); }
  catch (e) { fail(e, 'Files uploaded but not attached'); }
}
async function linkSketch(id) {
  const name = $('#pSkName').value.trim(); if (!name) return;
  const f = S.feats.get(id);
  if (!S.photoIndex[name] && !C.photoBaseUrl && !await confirmBox('Not in index', `"${name}" is not in the photo index yet. Link it anyway? It will show once the index includes it.`, 'Link anyway', 'primary')) return;
  const sketches = [...(f.sketches || []), { name, type: /\.pdf$/i.test(name) ? 'application/pdf' : 'image/*', added: new Date().toISOString() }];
  try { await S.store.updateFeature(id, { sketches }); mark(id); f.sketches = sketches; openFeature(id); toast('Sketch linked'); }
  catch (e) { fail(e, 'Not linked'); }
}
async function renderSketches(f) {
  const box = $('#pSketches'); if (!box) return;
  const list = f.sketches || [];
  $('#skCount').textContent = list.length ? String(list.length) : '';
  if (!list.length) { box.innerHTML = '<span class="muted">No sketches yet.</span>'; return; }
  // uploaded sketches have a storage path; linked ones are found in Drive by name
  const items = await Promise.all(list.map(async (s) => {
    if (s.path) { const u = await S.store.fileUrl(s.path); return u ? { thumb: /^image\//.test(s.type || '') ? u : null, big: u, open: u } : null; }
    return urlForName(s.name);
  }));
  if (S.sel !== f.id || !$('#pSketches')) return;
  box.innerHTML = list.map((s, i) => {
    const u = items[i];
    const pdf = /pdf/i.test(s.type || '') || /\.pdf$/i.test(s.name || '');
    let inner;
    if (!u) inner = `<div class="miss">Not found in photo index:<br>${esc(s.name)}</div>`;
    else if (u.thumb && (!pdf || !s.path)) inner = `<img src="${esc(u.thumb)}" alt="${esc(s.name)}" loading="lazy" referrerpolicy="no-referrer">`;
    else inner = `<a class="miss" href="${esc(u.open)}" target="_blank" rel="noopener">PDF</a>`;
    return `<div class="ph ${u ? '' : 'missing'} ${inner.includes('>PDF<') ? 'doc' : ''}" data-i="${i}">${inner}
      <div class="cap" title="${esc(s.name)}">${esc(s.name)}</div><button class="rm" data-i="${i}" aria-label="Remove sketch">Remove</button></div>`;
  }).join('');
  $$('img', box).forEach((img) => {
    const i = +img.closest('.ph').dataset.i;
    img.addEventListener('error', () => {
      const u = items[i];
      if (u && u.alt && img.src !== u.alt) { img.src = u.alt; return; }
      img.replaceWith(Object.assign(document.createElement('div'), { className: 'miss', textContent: 'Could not load (check Drive sharing): ' + list[i].name }));
    });
    img.addEventListener('click', () => {
      const s = list[i], u = items[i];
      if (/pdf/i.test(s.type || '') || /\.pdf$/i.test(s.name || '')) { window.open(u.open, '_blank', 'noopener'); return; }
      const imgs = list.map((x, k) => ({ x, u: items[k] })).filter((o) => o.u && !/pdf/i.test(o.x.type || '') && !/\.pdf$/i.test(o.x.name || ''))
        .map((o) => ({ name: o.x.name, from: 'Sketch', urls: o.u }));
      openLightbox(imgs, imgs.findIndex((o) => o.name === s.name));
    });
  });
  $$('.rm', box).forEach((b) => b.addEventListener('click', async () => {
    const i = +b.dataset.i, s = list[i];
    const msg = s.path ? `Remove "${s.name}"? The uploaded file is deleted.` : `Unlink "${s.name}" from this junction? The file in Google Drive is not touched.`;
    if (!await confirmBox('Remove sketch', msg, 'Remove')) return;
    const next = list.filter((_, k) => k !== i);
    try { await S.store.updateFeature(f.id, { sketches: next }); mark(f.id); f.sketches = next; if (s.path) await S.store.removeFile(s.path); openFeature(f.id); toast('Sketch removed'); }
    catch (e) { fail(e, 'Not removed'); }
  }));
}

// ---------------------------------------------------------------- lightbox
const LB = { items: [], i: 0 };
function openLightbox(items, i) {
  if (!items.length) return;
  LB.items = items; LB.i = Math.max(0, i);
  showLB(); $('#lightbox').hidden = false; $('.lb-close').focus();
}
function showLB() {
  const it = LB.items[LB.i], box = $('#lightbox');
  const img = $('img', box);
  img.onerror = () => { if (it.urls.alt && img.src !== it.urls.alt) img.src = it.urls.alt; };
  img.referrerPolicy = 'no-referrer';
  img.src = it.urls.big; img.alt = it.name;
  $('figcaption', box).innerHTML = `${esc(it.from)} · ${esc(it.name)} · <a href="${esc(it.urls.open)}" target="_blank" rel="noopener">Open original</a> · ${LB.i + 1}/${LB.items.length}`;
  $('.lb-prev').hidden = $('.lb-next').hidden = LB.items.length < 2;
}
$('.lb-close').onclick = () => { $('#lightbox').hidden = true; };
$('.lb-prev').onclick = () => { LB.i = (LB.i - 1 + LB.items.length) % LB.items.length; showLB(); };
$('.lb-next').onclick = () => { LB.i = (LB.i + 1) % LB.items.length; showLB(); };
$('#lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') $('#lightbox').hidden = true; });
document.addEventListener('keydown', (e) => {
  if ($('#lightbox').hidden) return;
  if (e.key === 'Escape') $('#lightbox').hidden = true;
  if (e.key === 'ArrowLeft') $('.lb-prev').click();
  if (e.key === 'ArrowRight') $('.lb-next').click();
});

// ---------------------------------------------------------------- photo index
function parseIndex(text) {
  const t = text.trim(); if (!t) return {};
  if (t[0] === '{') return JSON.parse(t);
  if (t[0] === '[') { const out = {}; for (const r of JSON.parse(t)) if (r && r.name && r.id) out[r.name] = r.id; return out; }
  const out = {};
  for (const r of parseCSV(t)) { const [a, b] = r.map((x) => (x || '').trim()); if (a && b && !/^name$/i.test(a)) out[a] = b; }
  return out;
}
$('#btnPhotoIndex').addEventListener('click', async () => {
  const needed = new Set();
  for (const f of S.feats.values()) { if (f.deleted) continue; const l = layerById(f.layer_id); if (l) photoNamesOf(f, l).forEach((n) => needed.add(n)); }
  const missing = [...needed].filter((n) => !S.photoIndex[n]);
  const body = `
    <p>Photo names on the map: <b>${needed.size}</b> · found in the index: <b>${needed.size - missing.length}</b> · missing: <b>${missing.length}</b></p>
    <p class="muted">The index matches each photo file name to its Google Drive file ID. Paste or load the file made by the Drive index script (JSON or CSV with name,id). New entries are added to the current index${S.store.mode === 'local' ? ' and go into the data file when you publish' : ' and are shared with everyone'}.</p>
    <div class="f"><textarea id="piText" rows="6" placeholder='{"55411-10_7_24.jpg":"1AbC…"}  or  name,id lines'></textarea></div>
    <div class="add-row"><button type="button" id="piFile">Load file…</button><button type="button" id="piMissing">Download missing names</button></div>`;
  const v = await dialog('Photo index', body, [{ v: 'clear', label: 'Clear index', cls: 'danger' }, { v: 'cancel', label: 'Close' }, { v: 'ok', label: 'Add to index', cls: 'primary' }], (el) => {
    el.addEventListener('click', async (e) => {
      if (e.target.id === 'piFile') { const [file] = await pickFiles('.json,.csv,.txt', false); if (file) $('#piText').value = await file.text(); }
      if (e.target.id === 'piMissing') download('missing-photo-names.csv', 'name\r\n' + missing.map(csvCell).join('\r\n'), 'text/csv');
    });
  });
  try {
    if (v === 'ok') {
      const add = parseIndex($('#piText').value);
      const n = Object.keys(add).length;
      if (!n) { toast('Nothing to add — paste JSON or name,id lines', true); return; }
      const merged = { ...(S.settings.photo_index || {}), ...add };
      await S.store.setSetting('photo_index', merged);
      S.settings.photo_index = merged; Object.assign(S.photoIndex, add);
      renderLayers(); if (S.sel) openFeature(S.sel);
      toast(`${n} photos added to the index`);
    }
    if (v === 'clear' && await confirmBox('Clear index', 'Remove all photo index entries added in the map? Entries already published in data/inventory.js stay until you publish again.')) {
      await S.store.setSetting('photo_index', {}); S.settings.photo_index = {};
      S.photoIndex = { ...S.fileIndex }; renderLayers(); if (S.sel) openFeature(S.sel); toast('Index cleared');
    }
  } catch (e) { fail(e, 'Photo index not saved'); }
});

// ---------------------------------------------------------------- search
let searchT;
$('#search').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 180); });
$('#search').addEventListener('keydown', (e) => {
  const lis = $$('#results li'); if (!lis.length) return;
  let i = lis.findIndex((x) => x.classList.contains('on'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); i = e.key === 'ArrowDown' ? Math.min(lis.length - 1, i + 1) : Math.max(0, i - 1); lis.forEach((x, k) => x.classList.toggle('on', k === i)); }
  if (e.key === 'Enter') (lis[i] || lis[0]).click();
  if (e.key === 'Escape') { $('#results').hidden = true; }
});
document.addEventListener('click', (e) => { if (!e.target.closest('#searchBox')) $('#results').hidden = true; });
function runSearch() {
  const q = $('#search').value.trim().toLowerCase();
  const out = $('#results');
  if (q.length < 2) { out.hidden = true; return; }
  let hits = [];
  for (const f of S.feats.values()) {
    if (f.deleted) continue;
    const l = layerById(f.layer_id); if (!l) continue;
    const lf = l.fields.find((x) => x.name === l.label_field);
    for (const fd of lf ? [lf, ...l.fields.filter((x) => x !== lf)] : l.fields) {
      const v = f.props[fd.name];
      if (v === null || v === undefined) continue;
      const s = String(v).toLowerCase();
      if (!s.includes(q)) continue;
      // exact matches on the label field (node ID, segment ID) come first
      const isLabel = fd.name === l.label_field;
      const score = (s === q ? 0 : s.startsWith(q) ? 1 : 2) + (isLabel ? 0 : 3);
      hits.push({ f, l, fd, v, score });
      break;
    }
    if (hits.length >= 3000) break;
  }
  hits = hits.sort((a, b) => a.score - b.score).slice(0, 60);
  out.innerHTML = hits.length ? hits.map((h, i) => `<li data-id="${esc(h.f.id)}" class="${i ? '' : 'on'}"><b>${esc(labelOf(h.f, h.l))}</b> <span class="muted">· ${esc(h.l.name)} · ${esc(h.fd.alias)}: ${esc(String(h.v).slice(0, 50))}</span></li>`).join('')
    : '<li class="muted">No matches</li>';
  out.hidden = false;
  $$('li[data-id]', out).forEach((li) => li.addEventListener('click', () => {
    const f = S.feats.get(li.dataset.id), l = layerById(f.layer_id);
    if (!l.visible) { l.visible = true; S.groups[l.id].addTo(map); restack(); renderLayers(); }
    out.hidden = true; openFeature(f.id).then(() => setTimeout(() => zoomTo(f.id), 80));
  }));
}

// ---------------------------------------------------------------- live updates from other people
function mark(id) { S.recent.set(id, Date.now()); }
function recentlyMine(id) { const t = S.recent.get(id); return t && Date.now() - t < 5000; }
function onFeatureChange(p) {
  const row = p.new && p.new.id ? p.new : p.old;
  if (!row || !row.id || recentlyMine(row.id)) return;
  if (p.eventType === 'DELETE') { const ll = S.lyr.get(row.id); if (ll) ll.remove(); S.lyr.delete(row.id); S.feats.delete(row.id); if (S.sel === row.id) closePanel(); }
  else { S.feats.set(row.id, row); if (layerById(row.layer_id)) drawFeature(row); if (S.sel === row.id && $('#pSave') && $('#pSave').disabled) openFeature(row.id); }
  renderLayers();
}
function onLayerChange(p) {
  const row = p.new && p.new.id ? p.new : p.old;
  if (!row || !row.id || recentlyMine(row.id)) return;
  if (p.eventType === 'DELETE') {
    if (S.groups[row.id]) map.removeLayer(S.groups[row.id]);
    S.layers = S.layers.filter((l) => l.id !== row.id);
  } else {
    const i = S.layers.findIndex((l) => l.id === row.id);
    if (i < 0) S.layers.push(row); else S.layers[i] = row;
    buildLayer(row); restack();
  }
  renderLayers();
}

// ---------------------------------------------------------------- start-up
// The layers come from data/inventory.js (a plain script), so the map also works
// when index.html is opened straight from a folder, with no web server.
function seedData() {
  const inv = window.INVENTORY;
  if (!inv || !Array.isArray(inv.layers)) throw new Error('The layer data (data/inventory.js) did not load. Make sure the data folder was uploaded with the other files.');
  return inv;
}
async function loadPublished() {
  const inv = seedData();
  await S.store.reset();
  await S.store.importData(inv.layers, inv.features, { seed: true });
  await S.store.setSetting('photo_index', inv.photo_index || {}, { seed: true });
  await S.store.setSetting('seed_version', inv.version, { seed: true });
  await S.store.setSetting('dirty', false, { seed: true });
}
async function reloadAll() {
  const { layers, features, settings } = await S.store.loadAll();
  Object.values(S.groups).forEach((g) => map.removeLayer(g));
  S.groups = {}; S.lyr.clear(); S.feats.clear();
  S.layers = layers.map((l) => ({ ...l, fields: l.fields || [], photo_fields: l.photo_fields || [] }));
  features.forEach((f) => S.feats.set(f.id, { ...f, props: f.props || {}, photos: f.photos || [], sketches: f.sketches || [] }));
  S.settings = settings || {};
  S.photoIndex = { ...S.fileIndex, ...(S.settings.photo_index || {}) };
  S.layers.sort((a, b) => a.sort - b.sort).forEach(buildLayer);
  restack(); renderLayers();
  if (S.sel && !S.feats.has(S.sel)) closePanel();
}
function showBanner(html) {
  const banner = $('#banner');
  banner.innerHTML = html + ' <button type="button" class="small" id="bannerX">Hide</button>';
  banner.hidden = false;
  $('#bannerX').onclick = () => { banner.hidden = true; map.invalidateSize(); };
  map.invalidateSize();
}
async function start() {
  document.title = C.title; $('#appTitle').textContent = C.title;
  const { store, error } = await window.makeStore();
  S.store = store;
  S.fileIndex = (window.INVENTORY && window.INVENTORY.photo_index) || {};
  try {
    const inv = seedData();
    let data = await store.loadAll();
    if (store.mode === 'supabase') {
      $('#mode').textContent = 'Live · edits shared'; $('#mode').classList.add('live');
      if (!data.layers.length && !(data.settings && data.settings.seeded)) {
        toast('Loading the survey layers for the first time…');
        await store.importData(inv.layers, inv.features);
        await store.setSetting('seeded', true);
      }
    } else {
      $('#mode').textContent = 'Saved in this browser';
      $('#btnReset').hidden = false;
      const st = data.settings || {};
      if (!data.layers.length || st.seed_version !== inv.version) {
        if (!data.layers.length || !st.dirty) await loadPublished();
        else showBanner('A newer version of the map data has been published. <button type="button" class="small" id="bnLoad">Load it</button> (your unsaved changes in this browser will be replaced — download a backup first if you need them).');
      }
      if (error) showBanner(`Could not connect to Supabase (${esc(error)}). Working in this browser instead.`);
      if ($('#bnLoad')) $('#bnLoad').onclick = async () => { await loadPublished(); await reloadAll(); $('#banner').hidden = true; toast('Published data loaded'); };
    }
    await reloadAll();
    const all = L.featureGroup(Object.values(S.groups));
    if (all.getBounds().isValid()) map.fitBounds(all.getBounds(), { padding: [20, 20] });
  } catch (e) { fail(e, 'Could not load the map data'); showBanner(esc(e.message || e)); }
  store.subscribe(onFeatureChange, onLayerChange);
}
$('#btnReset').addEventListener('click', async () => {
  if (!await confirmBox('Reload published data', 'Throw away the changes made in this browser and load the data published on the site (data/inventory.js)?', 'Reload')) return;
  closePanel(); await loadPublished(); await reloadAll(); toast('Published data loaded');
});

// "Publish" without a server: download a new data/inventory.js and upload it to GitHub.
$('#btnPublish').addEventListener('click', async () => {
  const feats = [...S.feats.values()].filter((f) => !f.deleted);
  let uploads = 0;
  const clean = feats.map((f) => {
    const photos = (f.photos || []).filter((p) => { if (p.path && S.store.mode === 'local') { uploads++; return false; } return true; });
    const sketches = (f.sketches || []).filter((p) => { if (p.path && S.store.mode === 'local') { uploads++; return false; } return true; });
    return { id: f.id, layer_id: f.layer_id, geometry: f.geometry, props: f.props, photos, sketches, deleted: false };
  });
  const note = uploads ? `<p><b>${uploads} photo/sketch file${uploads > 1 ? 's were' : ' was'} uploaded only in this browser and can't go into the data file.</b> Put those files in the Google Drive photo folder, update the photo index, and link them by file name instead.</p>` : '';
  const v = await dialog('Download data file', `${note}<p>This saves all ${S.layers.length} layers and ${clean.length} features, with the photo index, as <b>inventory.js</b>.</p>
    <p>To publish it for everyone: on GitHub open the <b>data</b> folder → <b>Add file → Upload files</b> → drop in <b>inventory.js</b> → <b>Commit changes</b>. The site updates within a few minutes.</p>`,
    [{ v: 'cancel', label: 'Cancel' }, { v: 'ok', label: 'Download inventory.js', cls: 'primary' }]);
  if (v !== 'ok') return;
  const now = new Date();
  const version = now.toISOString();
  const inv = { version, layers: S.layers.map(({ updated_at, ...l }) => l), features: clean, photo_index: S.photoIndex };
  const text = '// Road inventory data. Replace this file with the one from Data → Download data file to publish map edits.\nwindow.INVENTORY = ' + JSON.stringify(inv).replace(/</g, '\\u003c') + ';\n';
  download('inventory.js', text, 'text/javascript');
  if (S.store.mode === 'local') { await S.store.setSetting('seed_version', version, { seed: true }); await S.store.setSetting('dirty', false, { seed: true }); }
  toast('inventory.js downloaded — upload it to the data folder on GitHub');
});
$('#btnSide').addEventListener('click', () => document.body.classList.toggle('side-open'));
start();
}
