// Data storage: Supabase (shared, live) or the browser (preview mode).
// Both stores offer the same methods, so the map code does not care which one runs.
(function () {
  const C = window.APP_CONFIG;
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---------- small IndexedDB helper for preview mode ----------
  let dbp = null;
  function idb() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('road-inventory-webmap', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function idbGet(store, key) {
    const d = await idb();
    return new Promise((res, rej) => {
      const r = d.transaction(store).objectStore(store).get(key);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbPut(store, key, val) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key);
      t.oncomplete = () => res(); t.onerror = () => rej(t.error);
    });
  }
  async function idbDel(store, key) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(key);
      t.oncomplete = () => res(); t.onerror = () => rej(t.error);
    });
  }

  // ---------- preview mode: everything in this browser ----------
  class LocalStore {
    constructor() { this.mode = 'local'; this.urls = {}; this.data = null; this.persist = true; }
    async init() {
      try { this.data = await idbGet('kv', 'db'); } catch (e) { this.persist = false; }
      if (!this.data) this.data = { layers: [], features: {}, settings: {} };
    }
    async save() {
      if (!this.persist) return;
      try { await idbPut('kv', 'db', this.data); } catch (e) { console.warn('Could not save in browser', e); }
    }
    async loadAll() {
      return { layers: clone(this.data.layers), features: clone(Object.values(this.data.features)), settings: clone(this.data.settings) };
    }
    touch(opts) { if (!(opts && opts.seed)) this.data.settings.dirty = true; }
    async importData(layers, features, opts) {
      this.touch(opts);
      for (const l of layers) {
        const i = this.data.layers.findIndex((x) => x.id === l.id);
        if (i < 0) this.data.layers.push(clone(l)); else this.data.layers[i] = clone(l);
      }
      for (const f of features) this.data.features[f.id] = clone(f);
      await this.save();
    }
    async upsertLayer(l) { await this.importData([l], []); }
    async deleteLayer(id) {
      this.touch();
      this.data.layers = this.data.layers.filter((l) => l.id !== id);
      for (const [k, f] of Object.entries(this.data.features)) if (f.layer_id === id) delete this.data.features[k];
      await this.save();
    }
    async insertFeature(f) { this.touch(); this.data.features[f.id] = clone(f); await this.save(); }
    async updateFeature(id, patch) {
      if (!this.data.features[id]) return;
      this.touch();
      Object.assign(this.data.features[id], clone(patch), { updated_at: new Date().toISOString() });
      await this.save();
    }
    async purgeFeature(id) { this.touch(); delete this.data.features[id]; await this.save(); }
    async setSetting(k, v, opts) { if (k === 'photo_index') this.touch(opts); this.data.settings[k] = clone(v); await this.save(); }
    async uploadFile(blob, path) { await idbPut('files', path, blob); return path; }
    async removeFile(path) {
      try { await idbDel('files', path); } catch (e) { /* already gone */ }
      if (this.urls[path]) { URL.revokeObjectURL(this.urls[path]); delete this.urls[path]; }
    }
    async fileUrl(path) {
      if (this.urls[path]) return this.urls[path];
      let b = null;
      try { b = await idbGet('files', path); } catch (e) { b = null; }
      return b ? (this.urls[path] = URL.createObjectURL(b)) : null;
    }
    async reset() { this.data = { layers: [], features: {}, settings: {} }; await this.save(); }
    subscribe() {}
  }

  // ---------- Supabase: shared by everyone with the link ----------
  class SupabaseStore {
    constructor() {
      this.mode = 'supabase';
      this.sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey);
      this.bucket = C.storageBucket || 'uploads';
    }
    async init() {
      const { error } = await this.sb.from('layers').select('id').limit(1);
      if (error) throw error;
    }
    async loadAll() {
      const { data: layers, error: e1 } = await this.sb.from('layers').select('*').order('sort');
      if (e1) throw e1;
      const features = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await this.sb.from('features').select('*').order('id').range(from, from + 999);
        if (error) throw error;
        features.push(...data);
        if (data.length < 1000) break;
      }
      const { data: st, error: e3 } = await this.sb.from('settings').select('*');
      if (e3) throw e3;
      const settings = {};
      (st || []).forEach((r) => { settings[r.key] = r.value; });
      return { layers, features, settings };
    }
    async importData(layers, features) {
      if (layers.length) { const r = await this.sb.from('layers').upsert(layers); if (r.error) throw r.error; }
      for (let i = 0; i < features.length; i += 400) {
        const r = await this.sb.from('features').upsert(features.slice(i, i + 400));
        if (r.error) throw r.error;
      }
    }
    async upsertLayer(l) { const { error } = await this.sb.from('layers').upsert(l); if (error) throw error; }
    async deleteLayer(id) { const { error } = await this.sb.from('layers').delete().eq('id', id); if (error) throw error; }
    async insertFeature(f) { const { error } = await this.sb.from('features').insert(f); if (error) throw error; }
    async updateFeature(id, patch) {
      const { error } = await this.sb.from('features').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) throw error;
    }
    async purgeFeature(id) { const { error } = await this.sb.from('features').delete().eq('id', id); if (error) throw error; }
    async setSetting(k, v) { const { error } = await this.sb.from('settings').upsert({ key: k, value: v }); if (error) throw error; }
    async uploadFile(blob, path) {
      const { error } = await this.sb.storage.from(this.bucket).upload(path, blob, { contentType: blob.type || undefined, upsert: false });
      if (error) throw error;
      return path;
    }
    async removeFile(path) { await this.sb.storage.from(this.bucket).remove([path]); }
    async fileUrl(path) { return this.sb.storage.from(this.bucket).getPublicUrl(path).data.publicUrl; }
    subscribe(onFeature, onLayer) {
      this.sb.channel('inventory-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'features' }, onFeature)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'layers' }, onLayer)
        .subscribe();
    }
  }

  window.makeStore = async function () {
    if (C.supabaseUrl && C.supabaseKey) {
      if (!window.supabase) return { store: await localStore(), error: 'Supabase library did not load.' };
      try { const s = new SupabaseStore(); await s.init(); return { store: s }; }
      catch (e) { return { store: await localStore(), error: e.message || String(e) }; }
    }
    return { store: await localStore() };
  };
  async function localStore() { const l = new LocalStore(); await l.init(); return l; }
})();
