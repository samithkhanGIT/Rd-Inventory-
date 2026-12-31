// ============================================================
//  Web map settings — this is the only file you need to edit.
// ============================================================
window.APP_CONFIG = {
  title: 'Fort–Pettah Road Inventory',

  // OPTIONAL. Leave both empty to run without any server: edits are kept in the
  // browser, and you publish them by uploading data/inventory.js to GitHub
  // (Data → Download data file). Fill these in only if you later want live,
  // shared editing through a free Supabase project (see README).
  supabaseUrl: '',   // e.g. 'https://abcdefghijkl.supabase.co'
  supabaseKey: '',   // the "anon public" or "publishable" key (never the service_role key)
  storageBucket: 'uploads',

  // Photos are matched to Google Drive by file name through the photo index,
  // loaded inside the map (Data → Photo index) and saved into data/inventory.js.

  // Optional: a web folder that holds the photos by their file names,
  // e.g. 'https://example.com/photos/'. The file name is added to the end.
  photoBaseUrl: '',

  center: [6.9372, 79.8490],
  zoom: 16,
  labelZoom: 17,              // labels (node IDs, segment IDs) show from this zoom
  defaultBasemap: 'Google Hybrid'
};
