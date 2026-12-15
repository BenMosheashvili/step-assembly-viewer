/* Parses STEP / IGES / BREP files off the main thread with OpenCascade (occt-import-js). */
importScripts('occt/occt-import-js.js');

let occtReady = null;

const QUALITY = {
  draft: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.004, angularDeflection: 0.8 },
  normal: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0012, angularDeflection: 0.5 },
  fine: { linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0004, angularDeflection: 0.25 },
};

self.onmessage = async (e) => {
  const { buffer, name, quality } = e.data;
  try {
    if (!occtReady) {
      self.postMessage({ type: 'stage', stage: 'engine' });
      occtReady = occtimportjs({ locateFile: (p) => new URL('occt/' + p, self.location.href).href });
    }
    const occt = await occtReady;
    self.postMessage({ type: 'stage', stage: 'parse' });
    const ext = (name.split('.').pop() || '').toLowerCase();
    const bytes = new Uint8Array(buffer);
    const params = { linearUnit: 'millimeter', ...(QUALITY[quality] || QUALITY.normal) };
    let res;
    if (ext === 'igs' || ext === 'iges') res = occt.ReadIgesFile(bytes, params);
    else if (ext === 'brep' || ext === 'brp') res = occt.ReadBrepFile(bytes, params);
    else res = occt.ReadStepFile(bytes, params);
    if (!res || !res.success) throw new Error('parse-failed');

    const transfer = [];
    const meshes = res.meshes.map((m) => {
      const pos = new Float32Array(m.attributes.position.array);
      const nrm = m.attributes.normal ? new Float32Array(m.attributes.normal.array) : null;
      const idx = new Uint32Array(m.index.array);
      transfer.push(pos.buffer, idx.buffer);
      if (nrm) transfer.push(nrm.buffer);
      let color = m.color || null;
      if (!color && m.brep_faces && m.brep_faces.length && m.brep_faces[0].color) color = m.brep_faces[0].color;
      return { name: m.name || '', color, pos, nrm, idx };
    });
    self.postMessage({ type: 'done', root: res.root, meshes }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
