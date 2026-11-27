export type RunId = 'baseline' | 'case_0';
export type InputName = 'a' | 'D' | 'P_ant' | 'P_post' | 'rho' | 'q';
export type RunInputs = Record<InputName, number>;
export type ArrayDType = '<f8' | '<i4' | '<f4' | '|u1';
export type NumericArray = Float64Array | Int32Array | Float32Array | Uint8Array;
export type CurveValue = number | null;

export interface ArrayDescriptor {
  file: string;
  dtype: ArrayDType;
  shape: number[];
  order: 'C';
  axes: string[];
  units: string;
  bytes: number;
  sha256: string;
}

export interface PdeManifest {
  format_version: string;
  run_id: string;
  case_id: number | null;
  provenance: string;
  inputs: RunInputs;
  study_input_ranges: Record<InputName, { lo: number; hi: number; scale: string }>;
  fixed_parameters: Record<string, number>;
  units: {
    length: string;
    time: string;
    mass: string;
    concentration: string;
    internal_solver_concentration: string;
  };
  geometry: {
    domain: string;
    lens: string;
    target_proxy: string;
    a_mm: number;
    b_mm: number;
  };
  parameter_units: Record<string, string>;
  snapshot_times_days: number[];
  display_grid: {
    nr: number;
    nz: number;
    r_mm: number[];
    z_mm: number[];
    interpolation: string;
    outside_values: string;
  };
  arrays: Record<string, ArrayDescriptor>;
  boundaries_file: string;
  curves_file: string;
  metrics: Record<string, number | string | null>;
  verification?: Record<string, unknown>;
  web_mapping: {
    x_model_m: string;
    y_model_m: string;
    z_model_m: string;
    optical_axis: string;
    half_eye: string;
    source: string;
    time_interpolation: string;
    negative_display_handling: string;
  };
}

export interface PdeCurves {
  time_days: number[];
  target_proxy_ug_per_mL: CurveValue[];
  mass_ug: CurveValue[];
}

export interface PdeBoundaries {
  edges: number[][];
  classification: string[];
  target_proxy_edge_mask: number[];
  target_proxy_area_mm2: number;
  definitions: Record<string, string>;
  classification_precedence: string[];
}

export interface PdeRun {
  id: string;
  manifestUrl: string;
  baseUrl: string;
  manifest: PdeManifest;
  arrays: Record<string, NumericArray>;
  curves: PdeCurves;
  boundaries: PdeBoundaries;
  radialCount: number;
  axialCount: number;
  frameCount: number;
  concentrationFrames: Float32Array;
  insideMask: Uint8Array;
  rAxisMm: Float64Array;
  zAxisMm: Float64Array;
}

const EXPECTED_BINARY_ARRAYS: Record<string, { dtype: ArrayDType; dimensions: number; axes: string[]; units: string }> = {
  nodes: { dtype: '<f8', dimensions: 2, axes: ['node', 'coordinate_r_z'], units: 'mm' },
  triangles: { dtype: '<i4', dimensions: 2, axes: ['triangle', 'vertex'], units: 'zero-based node index' },
  nodal_concentration: { dtype: '<f4', dimensions: 2, axes: ['time', 'node'], units: 'µg/mL' },
  grid_concentration: { dtype: '<f4', dimensions: 3, axes: ['time', 'axial_z', 'radial_r'], units: 'µg/mL' },
  grid_inside_mask: { dtype: '|u1', dimensions: 2, axes: ['axial_z', 'radial_r'], units: '1=inside FEM mesh, 0=outside' },
  mass_weights: { dtype: '<f8', dimensions: 1, axes: ['node'], units: 'mm³' },
  target_weights: { dtype: '<f8', dimensions: 1, axes: ['node'], units: 'mm²' },
};

const DTYPE_BYTES: Record<ArrayDType, number> = {
  '<f8': 8,
  '<i4': 4,
  '<f4': 4,
  '|u1': 1,
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson<T>(text: string, label: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${String(error)}`);
  }
}

async function fetchJson<T>(url: string, signal: AbortSignal, label: string): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${label} request failed (${response.status})`);
  return parseJson<T>(await response.text(), label);
}

function validateIncreasing(values: number[], label: string): void {
  assert(values.length > 1, `${label} must contain at least two values`);
  for (let index = 0; index < values.length; index++) {
    assert(Number.isFinite(values[index]), `${label}[${index}] is not finite`);
    if (index > 0) {
      assert(values[index] > values[index - 1], `${label} must be strictly increasing`);
    }
  }
}

function validateRegularAxis(values: number[], expectedLength: number, label: string): void {
  assert(values.length === expectedLength, `${label} length does not match the grid dimension`);
  validateIncreasing(values, label);
  const spacing = values[1] - values[0];
  for (let index = 2; index < values.length; index++) {
    const actual = values[index] - values[index - 1];
    assert(
      Math.abs(actual - spacing) <= Math.max(1e-10, Math.abs(spacing) * 1e-8),
      `${label} is not a regular grid axis`,
    );
  }
}

function validateManifest(manifest: PdeManifest): void {
  assert(manifest.format_version === 'eye-pde-spatial/1.0', `Unsupported PDE export format: ${manifest.format_version}`);
  assert(manifest.units.length === 'mm', `Unsupported length unit: ${manifest.units.length}`);
  assert(manifest.units.time === 'day', `Unsupported time unit: ${manifest.units.time}`);
  assert(manifest.units.mass === 'µg', `Unsupported mass unit: ${manifest.units.mass}`);
  assert(manifest.units.concentration === 'µg/mL', `Unsupported concentration unit: ${manifest.units.concentration}`);
  assert(manifest.geometry.domain.includes('r>=0'), 'Expected an axisymmetric radial domain');
  assert(manifest.web_mapping.optical_axis === 'GLB Y, positive anterior', 'Unsupported GLB optical-axis mapping');
  const inputNames: InputName[] = ['a', 'D', 'P_ant', 'P_post', 'rho', 'q'];
  assert(Object.keys(manifest.inputs).sort().join(',') === [...inputNames].sort().join(','), 'Manifest inputs must contain exactly the six study parameters');
  for (const name of inputNames) {
    const value = manifest.inputs[name];
    const range = manifest.study_input_ranges[name];
    assert(Number.isFinite(value), `Input ${name} is not finite`);
    assert(Number.isFinite(range.lo) && Number.isFinite(range.hi) && range.lo <= range.hi, `Study range for ${name} is invalid`);
    assert(value >= range.lo && value <= range.hi, `Input ${name} is outside its declared study range`);
  }
  assert(Number.isFinite(manifest.geometry.a_mm) && manifest.geometry.a_mm > 0, 'Axial geometry is invalid');
  assert(Number.isFinite(manifest.geometry.b_mm) && manifest.geometry.b_mm > 0, 'Radial geometry is invalid');
  assert(Math.abs(manifest.geometry.a_mm - manifest.inputs.a) < 1e-9, 'Geometry a_mm does not match the run input');
  assert(Math.abs(manifest.geometry.b_mm - manifest.fixed_parameters.b) < 1e-9, 'Geometry b_mm does not match fixed parameter b');
  Object.entries(manifest.fixed_parameters).forEach(([name, value]) => assert(Number.isFinite(value), `Fixed parameter ${name} is not finite`));
  Object.entries(manifest.metrics).forEach(([name, value]) => {
    assert(value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)), `Metric ${name} must be finite, a string, or null`);
  });
  for (const file of [manifest.curves_file, manifest.boundaries_file]) {
    assert(typeof file === 'string' && file.length > 0 && !file.includes('\\') && !file.startsWith('/') && !file.split('/').some((part) => part === '..' || part === '.'), 'Manifest contains an unsafe referenced file path');
  }

  validateIncreasing(manifest.snapshot_times_days, 'snapshot_times_days');
  validateRegularAxis(manifest.display_grid.r_mm, manifest.display_grid.nr, 'display_grid.r_mm');
  validateRegularAxis(manifest.display_grid.z_mm, manifest.display_grid.nz, 'display_grid.z_mm');
  assert(manifest.snapshot_times_days[0] === 0, 'Spatial snapshots must start at day zero');
  assert(manifest.display_grid.r_mm[0] === 0, 'Radial grid must start at the axis');
  assert(manifest.display_grid.r_mm.at(-1) === manifest.geometry.b_mm, 'Radial grid endpoint does not match geometry.b_mm');
  assert(Math.abs(manifest.display_grid.z_mm[0] + manifest.geometry.a_mm) < 1e-9, 'Axial grid does not begin at -a');
  assert(Math.abs(manifest.display_grid.z_mm.at(-1)! - manifest.geometry.a_mm) < 1e-9, 'Axial grid does not end at +a');
  assert(manifest.units.concentration === 'µg/mL', 'Export concentration must already be in µg/mL');

  for (const [name, expected] of Object.entries(EXPECTED_BINARY_ARRAYS)) {
    const descriptor = manifest.arrays[name];
    assert(descriptor, `Missing manifest array descriptor: ${name}`);
    assert(descriptor.dtype === expected.dtype, `${name} has unexpected dtype ${descriptor.dtype}`);
    assert(descriptor.shape.length === expected.dimensions, `${name} has unexpected dimensions`);
    assert(descriptor.order === 'C', `${name} is not row-major C order`);
    assert(descriptor.axes.join(',') === expected.axes.join(','), `${name} has unexpected axis ordering`);
    assert(descriptor.units === expected.units, `${name} has unexpected units`);
    assert(descriptor.file && !descriptor.file.includes('\\') && !descriptor.file.startsWith('/') && !descriptor.file.split('/').some((part) => part === '..' || part === '.'), `${name} has an unsafe relative path`);
    assert(Number.isSafeInteger(descriptor.bytes) && descriptor.bytes > 0, `${name} has an invalid byte count`);
    assert(/^[a-f0-9]{64}$/i.test(descriptor.sha256), `${name} has an invalid SHA-256 declaration`);
  }

  const [snapshotCount, axialCount, radialCount] = manifest.arrays.grid_concentration.shape;
  assert(snapshotCount === manifest.snapshot_times_days.length, 'Grid frame count does not match spatial snapshot times');
  assert(axialCount === manifest.display_grid.nz && radialCount === manifest.display_grid.nr, 'Grid dimensions do not match display_grid');
  assert(manifest.arrays.grid_inside_mask.shape[0] === axialCount && manifest.arrays.grid_inside_mask.shape[1] === radialCount, 'Inside mask dimensions do not match concentration grid');
  assert(manifest.arrays.nodal_concentration.shape[0] === snapshotCount, 'Nodal concentration time dimension does not match spatial snapshots');
  assert(manifest.arrays.nodal_concentration.shape[1] === manifest.arrays.nodes.shape[0], 'Nodal concentrations do not match nodes');
  assert(manifest.arrays.triangles.shape[1] === 3, 'Triangles must have three node indices');
  assert(manifest.arrays.mass_weights.shape[0] === manifest.arrays.nodes.shape[0], 'Mass weights do not match nodes');
  assert(manifest.arrays.target_weights.shape[0] === manifest.arrays.nodes.shape[0], 'Target weights do not match nodes');
}

function elementCount(shape: number[]): number {
  return shape.reduce((product, dimension) => {
    assert(Number.isInteger(dimension) && dimension > 0, 'Binary array dimensions must be positive integers');
    return product * dimension;
  }, 1);
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function decodeArray(buffer: ArrayBuffer, descriptor: ArrayDescriptor): NumericArray {
  const count = elementCount(descriptor.shape);
  const view = new DataView(buffer);
  switch (descriptor.dtype) {
    case '<f8': {
      const values = new Float64Array(count);
      for (let index = 0; index < count; index++) values[index] = view.getFloat64(index * 8, true);
      return values;
    }
    case '<f4': {
      const values = new Float32Array(count);
      for (let index = 0; index < count; index++) values[index] = view.getFloat32(index * 4, true);
      return values;
    }
    case '<i4': {
      const values = new Int32Array(count);
      for (let index = 0; index < count; index++) values[index] = view.getInt32(index * 4, true);
      return values;
    }
    case '|u1':
      return new Uint8Array(buffer.slice(0));
  }
}

async function fetchArray(
  manifestUrl: string,
  name: string,
  descriptor: ArrayDescriptor,
  signal: AbortSignal,
): Promise<NumericArray> {
  const response = await fetch(new URL(descriptor.file, manifestUrl), { signal });
  if (!response.ok) throw new Error(`${name} request failed (${response.status})`);
  const buffer = await response.arrayBuffer();
  assert(buffer.byteLength === descriptor.bytes, `${name} byte count mismatch: expected ${descriptor.bytes}, received ${buffer.byteLength}`);

  const expectedBytes = elementCount(descriptor.shape) * DTYPE_BYTES[descriptor.dtype];
  assert(expectedBytes === descriptor.bytes, `${name} descriptor byte count does not match its shape and dtype`);
  const digest = await sha256Hex(buffer);
  assert(digest === descriptor.sha256, `${name} SHA-256 mismatch`);
  return decodeArray(buffer, descriptor);
}

function validateCurves(curves: PdeCurves): void {
  validateIncreasing(curves.time_days, 'curves.time_days');
  assert(curves.target_proxy_ug_per_mL.length === curves.time_days.length, 'Target curve length does not match its time axis');
  assert(curves.mass_ug.length === curves.time_days.length, 'Mass curve length does not match its time axis');
  for (const [seriesName, values] of [
    ['target_proxy_ug_per_mL', curves.target_proxy_ug_per_mL],
    ['mass_ug', curves.mass_ug],
  ] as const) {
    values.forEach((value, index) => {
      assert(value === null || Number.isFinite(value), `${seriesName}[${index}] must be finite or null`);
    });
  }
}

function validateBoundaries(boundaries: PdeBoundaries, nodeCount: number): void {
  assert(Array.isArray(boundaries.edges) && boundaries.edges.length > 0, 'Boundary edges are missing');
  assert(boundaries.edges.every((edge) => edge.length === 2 && edge.every((node) => Number.isInteger(node) && node >= 0 && node < nodeCount)), 'Boundary edges must contain valid node-index pairs');
  assert(boundaries.classification.length === boundaries.edges.length, 'Boundary classifications do not match boundary edges');
  assert(boundaries.target_proxy_edge_mask.length === boundaries.edges.length, 'Target proxy edge mask does not match boundary edges');
  assert(boundaries.target_proxy_edge_mask.every((value) => value === 0 || value === 1), 'Target proxy edge mask must contain only zero or one');
  assert(Number.isFinite(boundaries.target_proxy_area_mm2) && boundaries.target_proxy_area_mm2 > 0, 'Target proxy area is invalid');
}

export async function loadPdeManifest(manifestUrl: string, id: string, signal: AbortSignal): Promise<PdeRun> {
  const resolvedManifestUrl = new URL(manifestUrl, window.location.href).toString();
  const manifest = await fetchJson<PdeManifest>(resolvedManifestUrl, signal, 'PDE manifest');
  validateManifest(manifest);

  const arrayEntries = Object.entries(manifest.arrays);
  const [arrayValues, curves, boundaries] = await Promise.all([
    Promise.all(arrayEntries.map(async ([name, descriptor]) => [
      name,
      await fetchArray(resolvedManifestUrl, name, descriptor, signal),
    ] as const)),
    fetchJson<PdeCurves>(new URL(manifest.curves_file, resolvedManifestUrl).toString(), signal, 'PDE curves'),
    fetchJson<PdeBoundaries>(new URL(manifest.boundaries_file, resolvedManifestUrl).toString(), signal, 'PDE boundaries'),
  ]);

  validateCurves(curves);
  validateBoundaries(boundaries, manifest.arrays.nodes.shape[0]);
  assert(curves.time_days[0] === 0, 'Curve time must start at day zero');
  assert(Math.abs(curves.time_days.at(-1)! - manifest.snapshot_times_days.at(-1)!) <= 1e-9, 'Curve and spatial data must end at the same actual run time');
  assert(manifest.metrics.status === 'resolved' || manifest.metrics.status === 'censored', 'Run status must be resolved or censored');

  const arrays = Object.fromEntries(arrayValues) as Record<string, NumericArray>;
  const concentrationFrames = arrays.grid_concentration;
  const insideMask = arrays.grid_inside_mask;
  assert(concentrationFrames instanceof Float32Array, 'Grid concentration decoder returned an unexpected array type');
  assert(insideMask instanceof Uint8Array, 'Inside mask decoder returned an unexpected array type');
  Object.entries(arrays).forEach(([name, values]) => {
    if (values instanceof Uint8Array || values instanceof Int32Array) return;
    for (let index = 0; index < values.length; index++) assert(Number.isFinite(values[index]), `${name}[${index}] is not finite`);
  });
  assert(insideMask.some((value) => value === 1), 'Inside-domain mask contains no FEM-domain points');
  assert(insideMask.every((value) => value === 0 || value === 1), 'Inside-domain mask must contain only zero or one');

  return {
    id,
    manifestUrl: resolvedManifestUrl,
    baseUrl: new URL('.', resolvedManifestUrl).toString(),
    manifest,
    arrays,
    curves,
    boundaries,
    radialCount: manifest.display_grid.nr,
    axialCount: manifest.display_grid.nz,
    frameCount: manifest.snapshot_times_days.length,
    concentrationFrames,
    insideMask,
    rAxisMm: Float64Array.from(manifest.display_grid.r_mm),
    zAxisMm: Float64Array.from(manifest.display_grid.z_mm),
  };
}

export function loadPdeRun(runId: RunId, signal: AbortSignal): Promise<PdeRun> {
  return loadPdeManifest(`/pde/${runId}/manifest.json`, runId, signal);
}

export function bracketSnapshots(times: number[], time: number): { lower: number; upper: number; fraction: number } {
  if (time <= times[0]) return { lower: 0, upper: 0, fraction: 0 };
  const last = times.length - 1;
  if (time >= times[last]) return { lower: last, upper: last, fraction: 0 };

  let low = 0;
  let high = last;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (times[middle] <= time) low = middle;
    else high = middle;
  }

  return {
    lower: low,
    upper: high,
    fraction: (time - times[low]) / (times[high] - times[low]),
  };
}

export function interpolateCurve(times: number[], values: CurveValue[], time: number): CurveValue {
  const bracket = bracketSnapshots(times, time);
  const first = values[bracket.lower];
  const second = values[bracket.upper];
  if (first === null || second === null) return null;
  return first + (second - first) * bracket.fraction;
}