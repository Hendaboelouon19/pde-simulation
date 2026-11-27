# Eye PDE spatial export — format 1.0

Read `manifest.json` first. All referenced paths are relative to it. Binary files are uncompressed, little-endian, row-major (C order). The manifest records exact shape, dtype, byte count and SHA-256 for every binary array.

## Arrays

| Manifest key | Shape | Type | Meaning |
|---|---|---|---|
| nodes | [N,2] | Float64 | Original FEM [r,z] coordinates in mm |
| triangles | [E,3] | Int32 | Original zero-based FEM node indices |
| nodal_concentration | [Nt,N] | Float32 | Original nodal concentration, µg/mL |
| grid_concentration | [Nt,Nz,Nr] | Float32 | P1-interpolated concentration, µg/mL |
| grid_inside_mask | [Nz,Nr] | Uint8 | 1 inside original FEM mesh; 0 outside |
| mass_weights | [N] | Float64 | Axisymmetric integration weights, mm³ |
| target_weights | [N] | Float64 | Target surface integration weights, mm² |

`display_grid.r_mm` and `display_grid.z_mm` give grid coordinates. `snapshot_times_days` gives actual saved state times. The radial index varies fastest:

```javascript
const index = (timeIndex * Nz + axialIndex) * Nr + radialIndex;
const concentration = grid[index]; // µg/mL
```

Original FEM values are authoritative. The regular grid is only a display approximation. Outside-grid values are zero placeholders, not extrapolated concentrations; always read the explicit mask. Numerical negatives are preserved, not silently clipped.

## Browser binary loading

```javascript
const base = '/pde/baseline/';
const manifest = await fetch(base + 'manifest.json').then(r => {
  if (!r.ok) throw new Error('Manifest request failed');
  return r.json();
});
const descriptor = manifest.arrays.grid_concentration;
const response = await fetch(base + descriptor.file);
if (!response.ok) throw new Error('Field request failed');
const buffer = await response.arrayBuffer();
if (buffer.byteLength !== descriptor.bytes) throw new Error('Field size mismatch');
// Typical browser hardware is little-endian; DataView is explicit and portable.
const view = new DataView(buffer);
const grid = new Float32Array(buffer.byteLength / 4);
for (let i = 0; i < grid.length; i++) grid[i] = view.getFloat32(4 * i, true);
```

For Three.js, a radial/axial frame can be a RedFormat FloatType DataTexture with width=Nr and height=Nz. A sample at normalized endpoint coordinates u,v uses texel-center coordinates `((u*(Nr-1)+0.5)/Nr, (v*(Nz-1)+0.5)/Nz)`. Do not shift the field by half a grid cell. Interpolate concentrations first, then apply logarithmic color mapping. A log color scale is a display transformation, not different physics.

## Time playback

For time t between snapshots t0,t1, use concentration `(1-f)*C0 + f*C1` with `f=(t-t0)/(t1-t0)`. This produces smooth display transitions but is not an additional solver result. Never interpolate beyond the actual run horizon. Frame interpolation is separate from the backward-Euler integration step.

The default snapshot schedule is 0.05 days up to day 1; 0.25 days to day 10; 1 day to day 60; 2 days to day 120; 4 days thereafter to day 480. Only reached frames are exported. The final reached frame is always included.

## Coordinate mapping and geometry

Solver r,z are in millimeters. GLB model positions are in meters with Y as the optical axis:

```text
x_model = 0.001 * r * cos(phi)
y_model = 0.001 * z
z_model = -0.001 * r * sin(phi)
```

For a model-space point `(x,y,z)`, sample solver coordinates:

```javascript
const radialMm = 1000 * Math.hypot(x, z);
const axialMm = 1000 * y;
```

Apply any model-group rotation/translation to the field too, or invert it before sampling. Do not confuse the GLB z display-depth coordinate with the solver's axial z coordinate.

The full spheroid has axial semi-axis a and equatorial semi-axis b. Axisymmetric fields must be revolved about Y. The off-axis source is angularly averaged into a ring. A planar cut can therefore show two lobes initially. Half-eye mode cuts only the displayed field; never halve mass, change the PDE or recompute normalization.

The protruding anatomical lens is NOT subtracted from the solver. Its reflecting lens proxy is on the outer spheroid surface. Rendering a hole in the cloud cannot introduce a reflecting internal obstacle into the solution.

## Boundaries

`boundaries.json` provides original FEM edge endpoints, classifications (`axis`, `lens`, `ant`, `post`) and a separate target-proxy mask. Classification follows axis, then lens proxy, then anterior exit, then posterior exit precedence. The target proxy belongs to the posterior boundary; it is a measurement region, not an additional absorbing boundary.

The target area is a sum over the FEM boundary edges. Its average in µg/mL is `dot(target_weights, nodal_concentration)/target_proxy_area_mm2`. Total mass in µg is `dot(mass_weights, nodal_concentration)/1000`. The conversion is needed because 1 mL = 1000 mm³.

## Curves, censoring and units

`curves.json` saves full integration-step arrays:

- `time_days`
- `target_proxy_ug_per_mL`
- `mass_ug`

These times need not equal the spatial snapshot schedule. Exposure and half-life metrics use the existing full-step post-processing. `T` is total above-reference duration, not time of arrival; `t_entry` and `t_exit` are separate. If `status` is `censored`, do not present T as a fully resolved exposure duration. Unavailable scalar metrics use JSON null. The source NPZ's trailing NaNs are missing data, never zeros.

Concentrations in both exported binary field files are **already µg/mL**. Do not multiply by 1000 again. They were converted once from the internal solver's µg/mm³.

## Scientific and visual limitations

Numerical checks verify consistency with the supplied implementation and dataset, not clinical validity. The GLB anatomy is illustrative; an off-axis anatomical macula is not the on-axis target proxy. Opacity may be chosen for visibility, but must not change concentration. The website clamps negative concentrations to zero only when sampling the rendered slice/cloud and logarithmic color scale; exported arrays, curves, and metrics remain unchanged.
