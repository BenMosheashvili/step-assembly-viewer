# STEP assembly viewer

A 3D viewer for CAD assemblies that runs entirely in the browser. Drop in a STEP file exported from Creo (or SolidWorks, Fusion, Onshape, CATIA…) and explore it: orbit, browse the part tree, explode the assembly, cut a section, measure, and get mass and a bill of materials. The file is parsed on your machine with the OpenCascade CAD kernel compiled to WebAssembly, so nothing is uploaded anywhere.

![Exploded view with the spur gear selected](docs/exploded.png)

## בעברית

צופה תלת־ממדי להרכבות CAD שרץ כולו בדפדפן. גוררים קובץ STEP מ-Creo (או מכל תוכנת CAD אחרת) ומקבלים: עץ חלקים עם הסתרה ובידוד, תצוגת פיצוץ עם הנפשה, חתך לפי ציר, מדידת מרחק בין נקודות עם נעילה לפינות, חישוב נפח, שטח פנים ומסה לפי חומר, ורשימת חלקים (BOM) שסופרת חלקים זהים. הקובץ מעובד במחשב שלך עם ליבת ה-CAD של OpenCascade ב-WebAssembly, ולא עולה לשום שרת. הממשק בעברית ובאנגלית.

## Features

- **STEP, IGES and BREP import** with the real OpenCascade kernel ([occt-import-js](https://github.com/kovacsv/occt-import-js)), run in a Web Worker so the page stays responsive. Mesh quality can be set to draft, normal or fine.
- **Part tree** that keeps the assembly hierarchy and colours from the file, with search, show/hide per part or sub-assembly, isolate, and zoom-to.
- **Exploded view** with a slider or an animation, radial or along X, Y or Z. Sub-assemblies explode as a unit first, then their own parts spread out.
- **Section cut** along X, Y or Z with a position slider. Cut faces are shaded red, the way CAD tools show them, and the cut automatically faces the camera.
- **Measuring**: click two points to get the distance plus Δx, Δy and Δz. Points snap to mesh corners. Distances are computed from the true part positions, so they stay correct while the assembly is exploded.
- **Mass properties** for a part, a selection or the whole assembly: volume, surface area, bounding size, centre and mass. Pick a material per part (steel, aluminium, brass, titanium, ABS and others).
- **Bill of materials** that groups geometrically identical parts and counts them, with mass per item and a Copy CSV button.
- **CAD-style controls**: iso, front, top and right views, fit all, edge lines, X-ray around the selection, an axis triad, and a Y-up (Creo) or Z-up switch.
- **Hebrew and English**, with a full right-to-left layout.
- Fast picking on large models through a BVH ([three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh)).

| Section cut | Measuring |
| --- | --- |
| ![Section cut along Y](docs/section.png) | ![Measuring 150 mm between pillow blocks](docs/measure.png) |

![Hebrew interface with the bill of materials](docs/hebrew-bom.png)

## Run it

You need Node.js 18 or newer.

```bash
npm install      # also copies the OpenCascade WebAssembly files into public/occt
npm run dev      # opens a local dev server, usually http://localhost:5173
```

Build a static site into `dist/`:

```bash
npm run build
npm run preview
```

To put a live demo online for free, turn on GitHub Pages with a workflow that runs `npm ci && npm run build` and publishes `dist/`.

The build is plain static files with relative paths, so `dist/` can be hosted anywhere (GitHub Pages, Netlify, a university server) or opened from a local web server. Add `#sample` to the address to load the sample assembly straight away.

## Exporting from Creo

In Creo Parametric: **File → Save As → Save a Copy**, choose **STEP (\*.stp)** as the type, and keep the default AP214 setting so colours and the assembly structure are exported. Creo models are usually Y-up; the viewer opens files as Y-up, and the Display card switches to Z-up.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| F | Fit everything in view |
| 1 to 4 | Iso, front, top, right |
| E | Edges on or off |
| X | X-ray around the selection |
| S | Section cut |
| M | Measure |
| H / I | Hide / isolate the selection |
| Esc | Clear selection or leave measuring |

Mouse: left drag orbits, right drag pans, the wheel zooms, double-click zooms to a part, Shift-click adds to the selection.

## The sample assembly

`public/samples/shaft-drive.step` is a small shaft drive with 21 parts: a base plate, two pillow-block sub-assemblies (housing, 6004 bearing, M8 bolts and washers), a stepped Ø20 shaft, a module 2.5 spur gear, a V-belt pulley, a key and rubber feet. It is generated from code with [CadQuery](https://github.com/CadQuery/cadquery), so it can be rebuilt or changed:

```bash
pip install cadquery
python tools/make_sample.py public/samples/shaft-drive.step
```

## How it works

1. The file is read in the browser and sent to a Web Worker (`public/step-worker.js`).
2. The worker runs OpenCascade's STEP reader and mesher (WebAssembly) and returns the product tree plus one triangle mesh per part, already placed in assembly coordinates.
3. The main thread builds a three.js scene: one mesh per part with its own material, feature edges from `EdgesGeometry`, and a BVH for picking.
4. Volume comes from the divergence theorem (a sum of signed tetrahedra over the closed mesh), area from the triangle sum, and mass from volume times density. Results are only as exact as the mesh: use "Fine mesh" for tighter numbers on curved parts.
5. Explode offsets are applied as mesh positions, so measurements read from mesh-local coordinates always reflect the real assembled geometry.

Project layout:

```
index.html            page layout
src/main.js           scene, loading, tree, explode, section, measure, properties
src/i18n.js           English and Hebrew strings, material densities
src/style.css         styles (light and dark, LTR and RTL)
public/step-worker.js STEP/IGES parsing worker
public/samples/       sample STEP assembly
tools/                sample generator and the WebAssembly copy step
```

## Licence

The viewer code is MIT licensed (see `LICENSE`). It uses [three.js](https://threejs.org) (MIT), [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) (MIT) and [occt-import-js](https://github.com/kovacsv/occt-import-js), which bundles Open CASCADE Technology; both are LGPL-2.1 and are loaded as separate, unmodified files.
