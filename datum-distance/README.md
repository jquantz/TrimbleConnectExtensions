# MT_Surveyor: a Trimble Connect 3D Viewer extension

Load a file of survey points, set a datum, and choose a direction (X, Y or Z). Every point is drawn in the 3D view as a small marker with a label showing its distance from the datum in that direction. Marker and label are colored by band, for example green within tolerance, red above it, blue below it.

## Files

| File | Purpose |
|---|---|
| `index.html` | The side-panel UI. It loads the Trimble Connect Workspace API from Trimble's CDN. |
| `app.js` | All the logic: picking, measuring, coloring, labels, results table and CSV. |
| `manifest.json` | Tells Trimble Connect where the extension lives. |
| `icon.svg` | Icon shown in the 3D Viewer's extension list. |

## 0. Try it in a browser first (no Trimble account needed)

`demo.html` is a stand-in for the Trimble Connect 3D Viewer. It has a sample model with a slab, columns and beams, and a **Load sample point file** button that loads a 99-point slab flatness survey. The real extension panel runs beside it, connected to a simulated Workspace API. The demo has to be served over http, because browsers block the panel from talking to the viewer when the files are opened straight from disk:

```
cd datum-distance
python -m http.server 8000        # or: npx serve
```

Then open http://localhost:8000/demo.html. The extension notices it is inside the demo and uses the simulated viewer. Inside Trimble Connect it uses the real API as normal, so you can deploy the same files without changing anything.

## 1. Host it

Trimble Connect loads extensions from an **HTTPS URL**. The manifest has to be served with **CORS enabled**. Any static host will do:

- **GitHub Pages** (free): push this folder to a repo, then turn on Settings → Pages. Your URL will look like `https://<user>.github.io/<repo>/`. Pages already sends `Access-Control-Allow-Origin: *`.
- Netlify, Azure Static Web Apps, S3 + CloudFront, or your company web server all work too. If you use one of these, make sure `manifest.json` is served with `Access-Control-Allow-Origin: *`.

`manifest.json` is set up for `https://jquantz.github.io/TrimbleConnectExtensions/datum-distance/`. If you host it somewhere else, change `url`, `icon` and `infoUrl`.

**Renaming or changing the icon:** Trimble Connect reads the title and icon from the manifest when the extension is added. After changing either one, remove the extension under Settings → Extensions and add it again with the same manifest URL.

## 2. Install it in Trimble Connect

1. Open your project in Trimble Connect for Browser.
2. Go to **Settings → Extensions → Add custom extension**. You need to be a project admin.
3. Paste the URL of your `manifest.json` and save. Make sure the extension is switched on.
4. Open a model in the 3D Viewer. **MT_Surveyor** appears in the extensions panel.

## 3. Use it

1. **Point file**: click **Choose point file…** and pick your .txt or .csv. Before you measure, every point is labeled with its ID, so you can check the file landed in the right place. **Zoom to points** frames them.
2. **Datum**: set it in any of these ways:
   - **From file: High / Low**: uses the point with the highest or lowest value in the chosen direction (X, Y or Z). The datum keeps following that extreme: switch direction, reload the file or change the file units or shift, and it moves to the new high or low point. Setting the datum any other way turns this off.
   - **Select Face**: click a face of a model object. The viewer snaps to surfaces only, and the datum is the spot you clicked on that face. A face that is square to the chosen direction (for example the top of a slab when measuring Z) gives the same datum wherever you click it. If the face is sloped or runs parallel to the direction, the panel says so.
   - **Select Vertex**: click near a corner of a model object. The viewer snaps to vertices only, so the datum is the exact corner point.
   While a pick is waiting, its button reads **Cancel**. The panel names the object that was picked.
   - **Normal** (under the X/Y/Z boxes): click a face of a model object. The face becomes the datum and distances are measured perpendicular to it, instead of along X, Y or Z. This is useful for sloped slabs, ramps, walls and anything not square to the grid.
     - **+** is in front of the face, the side its surface faces. **Flip** swaps the signs.
     - While Normal is active, the Direction row shows *Normal to face*. **High** / **Low** pick the file point farthest in front of or behind the face, **Select Vertex** or typed coordinates move the datum to that spot, and **Select Face** picks a new face. All of these keep the plane parallel to the face.
     - Click **X**, **Y** or **Z** to go back to measuring along an axis.
   - **Type it**: enter coordinates in X / Y / Z. Only the box for the direction you're measuring matters, so typing an elevation in Z is enough.
   Once a datum is set, the points are measured straight away.
3. **Distance**: choose the direction (X, Y or Z), the **Units** (m, mm, ft, in, ft-in) and the **Precision**. For decimal units, precision ranges from 0 to 4 decimal places. For ft-in it ranges from 1" to 1/32". The labels update as soon as you change any of these. Under **Display options**:
   - **Points**: *Shaded spheres* (default) draws each point as a solid, lit ball in its band color. *Wireframe* draws an outline sphere instead.
   - **Diameter**: the size of each point, in the distance units (default 1/2"). Points are drawn at real size, so they stay small next to the model and grow as you zoom in.
   - **Show labels**: turn this off to see only the colored points.
   - **Unsigned**: shows distances without + or −, for example `1/4"` instead of `−1/4"`. Colors still follow the signed value, so a point below the datum stays blue.
   - **Leader length**: how far each label sits above its point, in the distance units (default 1'-0").
4. **Color**:
   - *Tolerance bands* (the default): four bands by distance from the datum, in either direction:
     - **Green**: within ±1/16"
     - **Yellow**: within ±1/8"
     - **Orange**: within ±1/4"
     - **Red**: anything further

     Each limit can be changed, and the limits are typed in the same units as the distances. For ft-in, type `1/16"`, `3/32"`, `0'-1 1/4"` or a bare number of inches. Limits are kept in increasing order. Because the bands ignore direction, they work the same whether the datum is the file's high point, its low point or anything in between. The legend and status line show how many points fall in each band.
   - *Above / below*: a blue-to-red scale centered on the datum. Leave Range blank to fit the data.
   - *Low to high*: a rainbow scale from the lowest point to the highest.
5. The results list shows count, min, max and mean, and how many points are out of tolerance. Click a row to zoom to that point. **Download CSV** or **Copy** exports the point, its coordinates, the distance and the color.
6. **Clear colors** puts the point-ID labels back. **Remove** (under Point file) takes the points out of the view.

## Point file formats

- One point per line. Values can be separated by commas, spaces, tabs or semicolons. Blank lines, header rows and lines starting with `#` or `//` are skipped.
  - `X,Y,Z` (for example `5.513,-4.69523,244.718`)
  - `ID,X,Y,Z[,description]`
  - `N,E,Z` and `ID,N,E,Z[,description]` (PNEZD). Northing becomes Y and easting becomes X.
- **Auto-detect** looks at the first data line. Four values with a leading integer or text are read as an ID followed by coordinates. A header row such as `Point,Northing,Easting,Elevation` switches the reading to N,E order. Headerless PNEZD files can't be told apart from ID,X,Y,Z files, so pick **ID, N, E, Z** for those.
- **File units**: m, mm, ft, US survey ft or in.
- **Shift file coordinates**: adds ΔX/ΔY/ΔZ (in file units) to every point. Use it if the file uses a different origin from the model as shown in the viewer.
- Points without an ID are numbered by their order in the file (`Pt 1`, `Pt 2`, …).

## Updating the hosted extension

GitHub Pages lets browsers keep a saved copy of files for about 10 minutes. `index.html` loads `app.js?v=10`. When you change `app.js`, raise that number so browsers pick up the new script along with the new page.

## Notes and limits

- Distances are signed: + means the point is in the positive axis direction from the datum (above it, for Z).
- The coordinates are those of the Trimble Connect viewer, in meters internally. If your points appear away from the model, the file and the model use different origins: use **Shift file coordinates**.
- The Workspace API doesn't document the units of a picked point. The extension checks the picked point against the clicked object's geometry and converts from millimeters if it needs to.
- Shaded spheres use the viewer's icon feature, which always faces the camera, with the diameter given as a real-world size. The Workspace API doesn't document the unit of an icon's size. If the spheres look the same size at every zoom level in Trimble Connect, the viewer is using screen pixels; switch to *Wireframe* until that's adjusted.
- Labels and colors exist only in your viewer session. They are removed when you close the extension. To keep a result, save a View in Trimble Connect while it's displayed.
