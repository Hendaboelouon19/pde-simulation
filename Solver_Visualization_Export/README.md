# PDE spatial export for your eye website

The existing solver and dataset are preserved. These additions export actual finite-element concentration fields, rather than reconstructing an animation from concentration/mass curves.

## Start here

Extract this entire package to a folder. Keep the Python files beside the updated notebook.

In the terminal, enter that folder, then install the export dependencies:

```powershell
py -m pip install -r requirements.txt
```

Open `PDE_solver_with_visualization_exports.ipynb`. Run **only the two new example cells in section 10**, one at a time. They import the extracted module directly, so you do not need to execute earlier notebook cells. Do not use Run All unless you intend to run the original analysis and 1,000-case generation too.

Alternatively, use the terminal:

```powershell
py visualization_export.py --output exports/baseline
```

For one existing dataset case:

```powershell
py visualization_export.py --case-id 0 --data-dir data --output exports/case_0
```

**Already generated:** `examples/baseline` and `examples/case_0` are ready to use. You do not need to run the notebook just to inspect them.

## Files

- `pde_solver.py`: importable mesh, assembly, initial condition, solver and post-processing. Importing it launches no computation. All scientific formulas are unchanged. When snapshots are requested, the final reached concentration is also saved.
- `visualization_export.py`: baseline/custom-case export, exact case-ID lookup, dataset comparisons and binary validation.
- `PDE_solver_with_visualization_exports.ipynb`: original notebook cells preserved, with an introductory note and section 10 added.
- `examples/baseline`: real baseline spatial export.
- `examples/case_0`: real case 0 export plus `dataset_comparison.json`.
- `data`: byte-identical copies of the original dataset, curves, metadata, refinement table and original notebook.
- `EXPORT_FORMAT.md`: files, units, axes, ordering, website coordinate mapping and rendering limits.
- `VERIFICATION.md`: checks performed and actual numerical comparisons.
- `tests`: executable numerical/export tests.

## Custom snapshot times

```python
from visualization_export import export_run
from pde_solver import BASELINE

manifest = export_run(
    BASELINE,
    output_dir='exports/custom',
    snapshot_times=[0, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 60, 120],
    nr=112,
    nz=160,
)
```

Snapshot times must align with the integration step (default 0.025 days). The exporter includes zero and the maximum allowed time, but exports only reached states, including the actual final state. If the solver extends beyond 120 days, this custom schedule needs later times for smooth playback; the default schedule already covers extensions to 480 days.

## Local solver API

The website can submit one-off runs to a local FastAPI service. The API accepts exactly the six existing study inputs, validates them against `pde_solver.RANGES`, and calls the existing `visualization_export.export_run()` with its production numerical and display-grid defaults. No solver equations, geometry, normalization, or study ranges are changed.

One spawned Python worker runs at a time, with up to three waiting jobs. Job state is persisted in `api_jobs.sqlite3`. Identical pending requests reuse their job; identical completed inputs reuse the validated result. A restart marks queued or running jobs as interrupted. A result becomes available under `/results/` only after `export_run()` and export validation succeed.

From the workspace root, open a PowerShell terminal and run:

```powershell
Set-Location 'D:\pde 3d model\Solver_Visualization_Export'
py -m pip install -r requirements.txt
py api.py
```

In a second PowerShell terminal, start the website:

```powershell
Set-Location 'D:\pde 3d model\eye-drug-diffusion-lab'
npm install
npm run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite (normally `http://127.0.0.1:5173/`). Vite proxies `/api` and `/results` to `127.0.0.1:8000`. Static baseline and case 0 exports load directly from `public/pde/` and remain available if the API is stopped. The API intentionally listens only on loopback.

The API endpoints are `POST /api/simulations` and `GET /api/simulations/{job_id}`. Completed manifests are returned as `/results/{job_id}/manifest.json`; all referenced arrays and JSON files are served from that job's validated directory only.

## Connect to the website

1. Copy one complete export directory into your website's `public/pde/baseline/`.
2. Fetch `/pde/baseline/manifest.json`.
3. Load its referenced grid binary and inside mask. Use the recorded dimensions, axes and times.
4. Use one grid frame per bracketing time, interpolating actual concentration values before mapping to color/opacity. Revolve the field using the documented r,z mapping. Keep anatomy and data in the same coordinate system.
5. Display the matching full-resolution curves and scalar metrics. These are not inferred from the rendering.

The website loads each manifest's referenced files relative to that manifest URL, so the same checked loader handles both `public/pde/` exports and API results. It keeps a displayed run visible while another simulation is pending and labels that state; draft, submitted, and displayed inputs remain distinct.

Do not generate spatial fields from `exposure_curves.npz`; it contains only integrated target concentration and total mass. An ML model predicting exposure duration also cannot supply spatial fields.

## Important model boundaries

The solver uses the methodology's full spheroid and reflecting outer lens proxy. It does not subtract the anatomical lens volume. The display GLB is illustrative and may overlap the solver domain. Do not hide this mismatch and claim an internal reflecting lens boundary was solved.

The target is an on-axis posterior surface proxy, not the anatomical off-axis macula. An axisymmetric off-axis source is an angularly averaged ring, not a single localized blob. Half-eye mode is a viewing cut only.

Study input ranges mix literature-based values and assumptions; export verification does not validate them clinically.

## Tests

```powershell
py -m unittest discover -s tests -v
```

The export-only workflow requires NumPy and SciPy. Running the preserved original notebook's full analysis additionally requires its original pandas, matplotlib, joblib, scikit-learn and Jupyter dependencies.
