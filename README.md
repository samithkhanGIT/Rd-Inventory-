# Fort–Pettah Road Inventory — web map

An editable web map of the road inventory survey (Colombo THRIVE, TOR item 8 / deliverable D6).
**No server or database is needed.** It runs on GitHub Pages, or straight from the folder on your computer (double-click `index.html`).

**Layers included:** Road (262 segments), Junctions (205), Guard Barriers, Bus Bays, Loading Unloading, Pedestrian Crossings, Sign post, Signal Lights and ThreeWheeler Taxi Stands. All of them are in one file, `data/inventory.js`.

## What you can do in the map

- **Layers** (left panel): show or hide, change colour and size, reorder (↑ ↓), choose the label shown on the map, rename field headings, add or remove fields, export as GeoJSON or CSV, and delete a layer.
- **Add layers** (**+ Add layer**): make a new empty layer of points, lines or areas, or import a GeoJSON, a zipped shapefile (.zip with .shp, .dbf, .shx and .prj) or a CSV with latitude and longitude columns.
- **Features:** click a point or line to open its details. You can:
  - edit any text and save it
  - move a point or reshape a line
  - add points or lines (**+ Point** / **+ Line** on a layer)
  - delete a feature, and restore it later from **Data → Deleted features**
- **Photos:** photos named in the survey fields (`Photo of the road`, `image`, `Picture` and so on) show once the photo index is loaded. You can link more photos by file name and remove photos. Click a photo to see it large.
- **Junction sketches:** every junction has a **Junction sketches** section. Link as many sketches (images or PDFs in your Drive folder) as you need, and remove them later. You can turn sketches on for other layers in their **Settings**.
- **Search** by any ID or value, for example `N120`, `Seg33` or a road name.
- **Basemaps:** Google Hybrid, Google Satellite, Google Streets, Esri World Imagery, OpenStreetMap, Carto Light, or none.

## How saving works (no server)

- **Your edits** save automatically in the browser you are using. They are still there when you come back, on the same computer and browser.
- **To publish edits for everyone**, click **Data → Download data file (publish edits)**. This downloads a new `inventory.js`. On GitHub, open the **data** folder → **Add file → Upload files** → drop in `inventory.js` → **Commit changes**. Within a few minutes everyone who opens the site sees the new version.
- **If a newer version is published** while you have unpublished edits in your browser, the map tells you and lets you choose when to load it.
- **To throw away your own edits**, click **Data → Reload published data**.
- **For a full copy at any time**, use **Data → Download backup** and **Restore backup**.

Only one person should edit and publish at a time. If two people publish edits made in separate browsers, the last upload replaces the earlier one.

---

## Setup

### 1. Publish on GitHub Pages (5 minutes)

1. On <https://github.com> click **New repository**, name it (for example `road-inventory-map`), make it **Public**, and create it.
2. Click **uploading an existing file**. Drag in **everything inside this folder**: index.html, README.md and the folders `css`, `js`, `lib`, `data`, `tools` and `supabase`. Then click **Commit changes**. Check that the `data` and `lib` folders appear in the repository; if they are missing, the map opens with no layers.
3. Go to **Settings → Pages**. Under **Build and deployment** choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and click **Save**.
4. After a minute or two the map is live at `https://YOUR-USERNAME.github.io/road-inventory-map/`.

### 2. Connect the photos and sketches from Google Drive

1. Upload the photo folder (about 1 GB) to Google Drive. Put the junction sketches there too, or in a subfolder. Name each sketch file clearly, for example `N120_sketch.pdf`.
2. Right-click the folder → **Share** → **General access: Anyone with the link** → **Viewer**. Without this, photos cannot show on the map.
3. Make the photo index, which lists each file name with its Drive file ID:
   - Open <https://script.google.com> → **New project** and paste in `tools/drive_photo_index.gs`. Replace `PASTE_YOUR_FOLDER_ID_HERE` with the folder ID (the long code after `/folders/` in the folder's address).
   - Click **Run** and allow access. It saves `photos_index.json` inside the photo folder.
4. In the map, go to **Data → Photo index → Load file…**, choose `photos_index.json`, and click **Add to index**. The photos now show in your browser.
5. To make them show for everyone, click **Data → Download data file** and upload `inventory.js` to GitHub as above.

When you add photos or sketches to the Drive folder later, run the script again, load the new index and publish.

**Data → Photo index** shows how many photo names on the map were found, and lets you download the list of missing ones.

---

## Good to know

- **Uploading photos from your computer** in the map (**Add photo** / **Upload sketch**) keeps them only in your browser, so they are not included in the published data file. For anything other people should see, put the file in the Drive folder and link it by name.
- **Drive files stay in Drive.** Removing a photo or sketch in the map only unlinks it; the file in Drive is not touched.
- **Google basemaps** are loaded straight from Google's tile servers, which is not an officially licensed use. Esri World Imagery and OpenStreetMap are also in the basemap list.
- **If the map opens with no layers,** the `data/inventory.js` file did not load. Check that the `data` folder was uploaded to GitHub, or sits next to `index.html` on your computer.

## Optional: live shared editing with Supabase

If several people need to edit at the same time and see each other's changes straight away, the map can save to a free Supabase database instead of the browser:

1. Create a project at <https://supabase.com> (Singapore region). In **SQL Editor**, run `supabase/setup.sql`.
2. Copy the **Project URL** and the **anon public** (or **publishable**) key from **Project Settings → API** into `js/config.js`. Never use the `service_role` or secret key here.
3. Upload the changed `config.js` to GitHub. The first time the map opens, it copies the layers into Supabase, and uploaded photos and sketches are then shared too.

With Supabase, anyone with the link can edit, so download backups now and then. A free project pauses after 7 days without visits; you can restore it from the dashboard.

## Files

| Path | What it is |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | The web map |
| `data/inventory.js` | All layers, features, layer settings and the photo index. Replace it to publish edits |
| `js/config.js` | Settings: title, map centre, default basemap, optional Supabase keys |
| `js/store.js` | Saving to the browser (default) or to Supabase (optional) |
| `lib/` | Leaflet 1.9.4, Leaflet-Geoman 2.17, supabase-js 2.49 and shpjs 4.0, bundled so no CDN is needed |
| `tools/drive_photo_index.gs` | Google Apps Script that builds the photo index from your Drive folder |
| `supabase/setup.sql` | Only for the optional Supabase setup |
| `photo_names_needed.txt` | The 1,009 photo file names referenced in the survey layers |
