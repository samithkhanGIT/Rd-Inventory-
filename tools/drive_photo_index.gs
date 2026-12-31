/**
 * Google Drive photo index for the road inventory web map.
 *
 * 1. Upload your photo folder to Google Drive.
 * 2. Right-click the folder → Share → General access: "Anyone with the link" (Viewer).
 * 3. Open https://script.google.com → New project, paste this file, and put the
 *    folder ID below (the long code after /folders/ in the folder's address).
 * 4. Click Run (allow access the first time). It makes "photos_index.json" in the
 *    same folder and shows how many photos it found.
 * 5. Download photos_index.json and either:
 *      - put it in the web map's data/ folder on GitHub (replace the empty one), or
 *      - open the map → Data → Photo index → Load file… → Add to index.
 * Run it again whenever you add photos to the folder.
 */
const FOLDER_ID = 'PASTE_YOUR_FOLDER_ID_HERE';
const MAKE_SHARED = false;  // set true only if photos don't inherit the folder's link sharing (slower)

function buildPhotoIndex() {
  const root = DriveApp.getFolderById(FOLDER_ID);
  const index = {};
  const duplicates = [];
  let count = 0;

  function walk(folder) {
    const files = folder.getFiles();
    while (files.hasNext()) {
      const f = files.next();
      const type = f.getMimeType();
      if (!/^image\//.test(type) && type !== 'application/pdf') continue;
      const name = f.getName();
      if (index[name]) { duplicates.push(name); continue; }
      index[name] = f.getId();
      count++;
      if (MAKE_SHARED) {
        try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* inherited from folder */ }
      }
    }
    const subs = folder.getFolders();
    while (subs.hasNext()) walk(subs.next());
  }
  walk(root);

  const old = root.getFilesByName('photos_index.json');
  while (old.hasNext()) old.next().setTrashed(true);
  root.createFile('photos_index.json', JSON.stringify(index), 'application/json');

  Logger.log('Indexed ' + count + ' photos. photos_index.json saved in the folder.');
  if (duplicates.length) Logger.log('Same file name found more than once (first one kept): ' + duplicates.join(', '));
}
