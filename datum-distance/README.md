# Datum Distance: a Trimble Connect 3D Viewer extension

Pick a datum, choose a direction (X, Y or Z), and the extension colors objects by their distance from the datum along that direction. It also labels each object in the 3D view with its signed distance.

## Files

| File | Purpose |
|---|---|
| `index.html` | The side-panel UI. It loads the Trimble Connect Workspace API from Trimble's CDN. |
| `app.js` | All the logic: picking, measuring, coloring, labels, results table and CSV. |
| `manifest.json` | Tells Trimble Connect where the extension lives. |
| `icon.svg` | Icon shown in the 3D Viewer's extension list. |

## 0. Try it in a browser first (no Trimble account needed)

`demo.html` is a stand-in for the Trimble Connect 3D Viewer. It has a sample model of survey points on sloped ground, a slab, columns and beams. The real extension panel runs beside it, connected to a simulated Workspace API. The demo has to be served over http, because browsers block the panel from talking to the viewer when the files are opened straight from disk:

```
cd datum-distance
python -m http.server 8000        # or: npx serve
```

Then open http://localhost:8000/demo.html. The extension notices it is inside the demo and uses the simulated viewer. Inside Trimble Connect it uses the real API as normal, so you can deploy the same files without changing anything.

## 1. Host it

Trimble Connect loads extensions from an **HTTPS URL**. The manifest has to be served with **CORS enabled**. Any static host will do:

- **GitHub Pages** (free): push this folder to a repo, then turn on Settings → Pages. Your URL will look like `https://<user>.github.io/<repo>/`. Pages already sends `Access-Control-Allow-Origin: *`.
- Netlify, Azure Static Web Apps, S3 + CloudFront, or your company web server all work too. If you use one of these, make sure `manifest.json` is served with `Access-Control-Allow-Origin: *`.

Then edit `manifest.json` and replace `https://YOUR-HOST/datum-distance/` with your real URL in `url`, `icon` and `infoUrl`.

## 2. Install it in Trimble Connect

1. Open your project in Trimble Connect for Browser.
2. Go to **Settings → Extensions → Add custom extension**. You need to be a project admin.
3. Paste the URL of your `manifest.json` and save. Make sure the extension is switched on.
4. Open a model in the 3D Viewer. **Datum Distance** appears in the extensions panel.

## 3. Use it

1. **Set the datum**, in one of three ways:
   - **Pick point**: click a spot on the model.
   - **From selection**: select one or more objects, then choose Center, Low side or High side.
   - **Type coordinates**: enter them directly in the X / Y / Z boxes. For example, set Z to a finished floor elevation.
2. **Choose a direction**: X, Y or Z. Only that component of the distance is measured. Switching direction re-measures straight away.
3. **Choose the objects**: either the current selection or all visible objects. Then pick which point of each object to measure: its center, low side or high side along the chosen axis.
4. **Choose how to color**:
   - *Above / below*: blue below the datum, white at the datum, red above it. The scale is symmetric. Leave Range blank to fit the data automatically.
   - *Low to high*: a rainbow scale from the minimum to the maximum distance.
   - *Tolerance bands*: green inside ±tolerance, red above, blue below. This is good for checking elevations or flatness.
5. Press **Color & measure**. Labels go on the farthest objects first, up to the max you set, so the extremes are always labeled.
6. Click a row in the results to select the object and zoom to it. Use **Download CSV** or **Copy** to export.
7. **Clear** removes the colors and labels.

## Point files

Under **Objects**, choose **Points from file**, then **Choose point file…**. The points are drawn as markers in the 3D view and the camera zooms to them. After that, everything works the same as with model objects: set a datum, pick X, Y or Z, choose a color mode, and press **Color & measure**.

- **Accepted layouts**: one point per line. Values can be separated by commas, spaces, tabs or semicolons. Blank lines, header rows and lines starting with `#` or `//` are skipped.
  - `X,Y,Z` (for example `5.513,-4.69523,244.718`)
  - `ID,X,Y,Z[,description]`
  - `N,E,Z` and `ID,N,E,Z[,description]` (PNEZD). Northing becomes Y and easting becomes X.
- **Auto-detect** looks at the first data line. Four values with a leading integer or text are read as an ID followed by coordinates. A header row such as `Point,Northing,Easting,Elevation` switches the reading to N,E order. Headerless PNEZD files can't be told apart from ID,X,Y,Z files, so pick **ID, N, E, Z** for those.
- **File units**: m, mm, ft, US survey ft or in. Changing the units, the column order or the shift re-reads the file straight away.
- **Shift file coordinates**: adds ΔX/ΔY/ΔZ (in file units) to every point. Use it if the file uses a different origin from the model as shown in the viewer.
- Points are named `Pt <ID>`, or `Pt <line number>` when there is no ID, with any description added. The CSV export lists the file name in the Model column.
- **Remove** takes the points out of the view. Closing the extension removes them too.

## Notes and limits

- Distances are signed: + means the object is in the positive axis direction from the datum. Turn on *Unsigned* under Label options if you only want magnitudes on the labels.
- Measurements come from each object's **bounding box**. For points, columns, slabs and other regular objects this is exact. For sloped or curved objects, "Low side" and "High side" give the extreme of the box.
- The coordinates are those of the Trimble Connect viewer, in meters internally. The viewer may show models in a local or shifted coordinate system, so typed datum values must be in the same system the viewer uses. Picking or "From selection" avoids this problem.
- The Workspace API doesn't document the units of a picked point. The extension checks the picked point against the clicked object's geometry and converts from millimeters if it needs to. The datum line in the panel says when it did this.
- **All visible objects** on a large model can mean tens of thousands of objects. The extension asks before measuring more than 20,000. In federated models, measuring container or assembly objects may also color their children.
- Colors and labels exist only in your viewer session. They are cleared when you press Clear or close the extension. To keep a result, save a View in Trimble Connect while it's displayed.
