# MT_Sequencer: a Trimble Connect 3D Viewer extension

Metropolitan Timber · v1.0

This extension runs as a side panel inside the Trimble Connect for Browser 3D Viewer. You use it to:

1. **Record** an erection sequence by clicking objects in the order they will be installed (Phase 1).
2. **Fine-tune** that sequence from a CSV schedule. Rows are matched to objects by **GUID** first and then by **Mark** (Phase 2). If you turn on **Auto-assign on select**, clicking any object looks it up in the schedule and gives it the right sequence.
3. **Write** the Sequence ID, step number, phase and date into a Trimble Connect **property set** on each model object, so everyone on the project can see them in the Properties panel.
4. **Play** the build: future steps are hidden or ghosted, the current step is highlighted, and finished steps are coloured by phase.

---

## 1. Host the files

The extension is a static web page, so there is no build step and no server code. Put the whole folder on any **HTTPS** host. Some options:

- **GitHub Pages**: push the folder to a repo and turn on Pages. You get a URL like `https://<org>.github.io/tc-sequencer/`.
- An Azure Static Web App, an AWS S3 bucket behind CloudFront, Netlify, or your company web server.

Then edit `manifest.json` and replace `https://YOUR-HOST/tc-sequencer/` with your real URL in `url`, `icon` and `infoUrl`.

> To try it before hosting, run `python -m http.server` in the folder and open `http://localhost:8000/index.html?mock`. This starts a demo mode with a fake 2-storey timber frame and a fake property-set service.

### Updating the hosted copy
Every file reference carries a version number, like `js/app.js?v=1.2.0`, and the panel shows the running version next to the object and step counts. Before you upload a new version, run `python tools/set_version.py <new version>` so browsers fetch fresh files instead of mixing cached old ones with new ones. To upload, delete the `tc-sequencer` folder in the repo, then drag the whole folder onto GitHub's **Upload files** page. Allow about 10 minutes before every browser picks up the new `index.html`.

## 2. Install it in Trimble Connect

1. Open a project in Trimble Connect for Browser and go to **Settings → Extensions** (some versions call it Apps & Capabilities).
2. Choose **Add custom extension** and paste the URL of your `manifest.json`.
3. Open a model in the **3D Viewer**. **MT_Sequencer** now appears in the viewer's extension side panel.

## 3. One-time property set setup (for writing the Sequence ID)

You need a Trimble Connect **Business Premium** (or higher) licence to create property sets. Do this once per project, or use a shared library:

1. In Trimble Connect, open a model in the 3D Viewer, select an object, open the **Properties** panel and click **⋯ → Manage property set libraries**. Create a **property set library** (for example *Metropolitan Timber*).
2. In that library, create a **property set** called *Construction Sequence* with these fields:

   | Field | Type | Notes |
   |---|---|---|
   | `SequenceID` | Text | **Required.** Example: `L2-CLT-014` |
   | `SequenceNo` | Integer | Step order, used to sort |
   | `Phase` | Text | Example: `Level 2` |
   | `PlannedDate` | Text / Date | Optional, shown during playback |

3. Click **Publish** at the top right of the Property Set Libraries page. The extension only finds libraries once they're published.
4. In the extension, open **Write → Connect to property sets**. The first time, Connect asks you to let the extension use your session; click allow. Then pick the library and the property set. The field mapping fills itself in when your field names look like the ones above.

If Connect reports that no library was found, the extension shows these steps. If your library still doesn't appear, use **Use a library ID instead** and paste its ID.

### Fields to write
After you pick a library and property set, the Write tab lists **every field in that property set**, including any added later in Connect. A new field shows up the next time you connect, with a note in the log. For each field, choose where its value comes from:

| Source | Writes |
|---|---|
| **Sequence:** Sequence ID, Step, Order, Sequence phase, Planned date | The value from MT_Sequencer |
| **Model property: Same name on the object** | The object's own model property with the same name. The set with the same name as this property set is checked first, so `MT.Zone` fills a field called Zone. |
| **Model property, grouped by property set** | That exact property, for example `MT.Level`. The list holds every property found on your model objects. |
| **Fixed value…** | The text you type, on every object written |
| **Leave as is** | Nothing. The value already stored on the object is kept. |

The extension builds the property list by reading your sequenced objects plus an even sample of up to 1,500 objects across all loaded models. A line above the fields shows how many properties it found. Press **Rescan** after loading another model or sequencing more objects. A property that only some objects have, like a hanger type on beams, is written where it exists and skipped elsewhere.

Defaults: fields named like SequenceID, SequenceNo/Order, Step or PlannedDate get the matching sequence value. Every other field reads the model property of the same name. If an object has no value for a field, that field is skipped rather than blanked. Values are converted to the field's type (text, whole number, number or yes/no). The mapping is remembered separately for each property set.

**Write changes** only writes objects marked ● (changed). After you add a field or change a source, use **Rewrite all** to fill it in on every object.

### Object link format (important, check this once)

A property set value is attached to a model object through a *link*. The default the extension uses is `frn:entity:{guid}`. To make sure it matches what Trimble Connect uses on your models:

1. In the 3D Viewer, select **one** object, open **Properties → Add properties**, add the *Construction Sequence* set and type any value.
2. In the extension, press **Write → Detect**. It reads that link and learns the exact format, for example `frn:entity:{guid}` or a version that includes the model ID. The format is saved for future writes.

After you write, select an object and open its Properties panel. The *Construction Sequence* set shows the value. If it doesn't show up right away, reload the model.

## 4. Workflow

### Phase 1: record by clicking
- **Record** tab: set the **Phase / prefix** (for example `L1`) and the **ID format** (`{phase}-{n:3}` produces `L1-001`). Press **Start recording**.
- Click objects in the 3D view in erection order. Each click becomes the next step.
- To put several objects in one step (for example a whole bay of joists or a multi-piece lift), Ctrl-click or box-select them together. You can also tick **Hold step** and click them one by one, then press **Next step ›**.
- If you click an object that already has a sequence, it is skipped. Tick **Re-sequence** if you want to move it.
- **Re-order by dragging** in the list:
  - Drag the **⋮⋮** grip (mouse, pen or touch) to move one object. If several rows are selected, they all move together.
  - Drag the **step number** to move the whole step.
  - Drop on the **top or bottom edge** of a row to make a new step before or after it, or on the **middle** of a row to join that step.
  - Click-recorded steps are renumbered automatically, so IDs always follow the order. IDs that came from a CSV, or that you typed yourself, are kept. A piece split off one of those steps gets a suffix, for example `L1-COL-01-2`.
- **Undo last step**, **Remove selected**, **Renumber** (closes gaps) and inline editing of any ID in the list are all available.

### Record table columns
The list shows **Step** and **Name**, then the columns set in **⚙ Settings → Record table columns**. The defaults are `MT.Phase`, `MT.Level` and `MT.Type`, in that order, from the object's *MT* property set. To change the order, reorder the lines. The Sequence ID isn't a column: hover over a step number to see it. You can also see it in the panel's object card and in the Play tab. Write one property per line as `Set.Property`. The column title is the part after the last dot. The quickest way to add one: select an object, press **Show properties of selected object**, click **+ Column** next to the property, then **Save**. The filter box searches these columns too, and **Download sequence CSV** includes them. The object's Mark isn't a column any more, but it still shows when you hover over the Name, and it's still used to match CSV rows.

### Phase 2: fine-tune from a CSV schedule
- **Schedule** tab: drop in a CSV (`samples/schedule_template.csv` shows the layout):

  ```
  GUID,Mark,SequenceID,Order,Phase,PlannedDate
  ,C101,L1-COL-01,1,Level 1,2027-03-01
  ```

  - **GUID** can be in any format: an IFC 22-character GlobalId, a 36-character UUID, or Tekla's `ID…` format.
  - **Mark** is read from the object property listed in **⚙ Settings**. The default is Tekla's *Assembly/Cast unit Mark*, then `Mark` and `Tag`. Use **Show properties of selected object** to pick the right one for your models.
  - Rows that share a SequenceID become **one step** (one lift or pick).
  - **Order** sets the playback order. Without it, steps sort naturally by ID.
- **Apply to**: choose *Objects already in my sequence* to only re-label what you clicked, or *Every matching object in the loaded models* to sequence straight from the schedule.
- Press **Match**, check the report (rows that matched nothing, marks shared by several objects, objects missing from the CSV), then press **Apply**.
- **Auto-assign on select**: with a schedule loaded, selecting objects in the 3D view assigns their sequence immediately.

### Play
**Playback: Build up from empty** starts with every object hidden. Each step adds its objects (highlighted), earlier steps stay shown, and future steps and unsequenced objects stay hidden. It uses Trimble Connect's *show only these objects* with exactly the objects built so far, so nothing appears early. **Custom** lets you choose how future and unsequenced objects look (hidden, ghosted or unchanged).

Use ▶ to play, step with ◀ and ▶|, or drag the slider. **Built objects** can be coloured by phase, left in their original colour, or coloured by data. With **Colour by data…**, pick any field:
  - **Schedule (CSV):** any column of the schedule you applied, such as Type or Weight. Every column of the CSV is now kept with each object.
  - **Model properties:** for example `MT.Type`.
  - **Sequence values:** phase, Sequence ID or planned date.

  Text values get one colour each. Numbers with more than six different values, like weights, get a light-to-dark scale. **Colours** lets you force either style. A legend under the options shows what each colour means, and objects with no value are grey. Video export uses the same colours.

  **Unsequenced objects: Hidden** uses Trimble Connect's own *show only these objects* with the sequenced objects. If the viewer can't do that, the extension hides every other object one by one, keeping the containers your objects sit in, like assemblies and storeys. **Ghosted** objects (unsequenced or future steps) are drawn in light grey. The **Ghost opacity** slider (2–60%, default 15%) sets how see-through they are. Lower values are more transparent. Tick **Zoom to each step** to have the camera follow the build. Each step is framed in **one camera move**, aimed at the centre of the step, with no zoom-in-then-out:
  - **Camera angle:** *Current view* keeps whatever angle the 3D view has, so you can orbit and the next step uses the new angle. *Saved angle* always uses the angle you stored with **Save current angle**: orbit the 3D view to the angle you want, then press it. **Preview** frames the whole sequence from the saved angle.
  - **Distance:** *Tight* just fits the step. *Medium*, *Wide* (default) and *Very wide* stand 1.5×, 2× and 3× further back for more context.
  - **Camera move:** *Cut* (default) jumps straight to each step. *Glide* makes one smooth move. Video export always cuts, so every frame is sharp.

### Export a video
- In the **Play** tab, set the playback options and position the camera in the 3D view, then choose a resolution (720p or 1080p) and a time per step, and press **Export MP4**.
- The extension steps through the sequence, captures the 3D view at every step, and makes an H.264 (Main profile) MP4 that plays in the Windows Media Player and Films & TV apps, QuickTime, PowerPoint and on phones. Browsers package H.264 differently (Firefox leaves out the MP4 stream header), so `js/h264.js` repackages the output to the strict MP4 layout these players need. It also builds a correct decode timeline when the encoder uses B-frames, which Windows' H.264 encoder does under Firefox. A caption band can show the Sequence ID, the step's object names, phase, date and progress. Object names are summarised: identical objects are counted, like `GLULAM COLUMN 300x300 ×2`, and mixed steps list the first two names with `+N more`. The video starts with a 1 s intro and holds the last step for 2 s.
- Leave the 3D view alone while it records. A preview opens when it's done, and the file downloads straight away. If your browser blocks the download inside Connect, right-click the preview and choose **Save Video As**.
- You need a current Chrome, Edge or Firefox. On older browsers it falls back to a WebM file.

### Write and share
- **Write changes** pushes only the objects you edited (shown with ● in the list). **Write selected** and **Rewrite all** are also available. Writes go in batches of 500.
- **Load sequence from property set** rebuilds the sequence from what's stored in Connect, so a teammate can open the same animation.
- **Download sequence CSV** writes one row per sequenced object, in build order. Open **Columns to include** to choose the columns:
  - **Sequence data:** GUID, IFC_GUID, Mark, Name, SequenceID, Step, Order, Phase, PlannedDate, WrittenToConnect.
  - **Model properties:** every property found on your model objects, grouped by property set. Use the search box to find one, and **All / None** to tick a whole group.
  - Sequence columns come first, then model properties in the order you ticked them. Model property headers are `Set.Property`, for example `MT.Level`. An object without a property gets a blank cell.
  - Your choice is remembered. To load the file back in the Schedule tab, keep **GUID** (or **Mark**) and **SequenceID** ticked.

Your work in progress is also saved automatically in your browser for each project.

## 5. Notes and limits

- **Marks aren't always unique.** Identical Tekla assemblies share a mark, so a mark-only CSV row tags *all* of them, and the Match report lists these cases. Use GUIDs when identical pieces need different sequences.
- **Assembly vs part selection.** If assembly selection is on in the viewer, one click selects every part of the assembly, and they all land in the same step.
- GUIDs come from the viewer's external object IDs. For IFC models these are stable across model versions, so a sequence carries over to the next revision.
- The property set service is reached in the project's region (North America, Europe or Asia-Pacific). Choose a different one in ⚙ if needed.

## Files

```
manifest.json        Extension manifest (edit the URLs)
index.html           Panel UI
css/app.css
js/app.js            UI and workflow
js/camera.js         Camera framing maths for zoom to each step (unit-tested)
js/video.js          MP4 export (WebCodecs + vendored mp4-muxer, MIT)
js/h264.js           Repackages H.264 for strict players (unit-tested)
js/vendor/           mp4-muxer library
js/tc.js             Workspace API wrapper (selection, properties, colour/visibility)
js/pset.js           Property Set + Organizer REST client
js/seqcore.js        Pure logic: GUID conversion, CSV, matching, steps (unit-tested)
js/mock.js           Local demo viewer (only loads with ?mock or outside Connect)
tools/set_version.py Stamps a version on all file references (run before uploading)
tools/build_demo.py  Bundles a single-file demo page into dist/demo.html
samples/schedule_template.csv
tests/seqcore.test.mjs   Run with: npm test
```
