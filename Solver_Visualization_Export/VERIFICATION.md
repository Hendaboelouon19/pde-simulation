# Verification report

This report checks numerical/export consistency with the uploaded solver and data. It is not clinical validation, and it does not establish that the illustrative eye geometry is a patient-specific mesh.

## Scientific code preservation

The FEM mesh, weighted mass matrix, diffusion/Robin assembly, initial condition, stopping rule and outcome calculations are unchanged. The importable solver adds only final-field saving when spatial snapshots are requested. Importing the module runs no analysis. The original notebook cells and data files are preserved.

The triangle-area factor is already contained in G through its denominator 4*A. No extra factor has been introduced. An independent affine-energy identity and a fully reflecting constant solution are tested.

## Baseline export

| Quantity | Result |
|---|---|
| Initial integrated mass | 500 µg |
| Initial mass absolute error | 0.000e+00 µg |
| Maximum relative mass-balance error | 6.7382e-13 |
| Mass-balance acceptance | < 0.001 (0.1%) — pass |
| Exposure duration T | 72.9717027480 days |
| Mass half-life | 7.6677627026 days |
| Run status | resolved |
| Actual final time | 120.0 days |
| Snapshot count | 137 |
| Original FEM node count | 4581 |
| Display grid | 160 axial × 112 radial |
| P1 nodal reproduction max error | 1.8190e-12 µg/mL |
| Minimum nodal concentration | 7.1967e-71 µg/mL |

Baseline T and half-life match the provided refinement-table row at h=0.2 mm, dt=0.025 day to at least eight decimal places. Every binary array passed dimension, finite-value and SHA-256 checks. Concentrations are converted once; integrating the exported Float32 initial field against mass weights reproduces 500 µg within 0.0001 µg.

## Dataset case 0

The CSV row is selected by case_id, and its NPZ curve is independently selected from the NPZ case_id array.

| Quantity | Fresh vs stored absolute difference | Pass |
|---|---|---|
| T | 6.590408e-08 | True |
| t_half | 5.714603e-09 | True |
| t_entry | 1.378871e-09 | True |
| t_exit | 6.072829e-07 | True |
| C_mac_ug_per_mL | 2.125759e-06 | True |
| M_ug | 1.517275e-05 | True |

Scalar tolerances are 2e-5 + 2e-6 × absolute stored value. Curve samples use 1e-6 + 2e-5 × absolute stored value, allowing for the supplied CSV's eight-significant-digit input rounding and Float32 NPZ curves. All comparisons passed. The 720 trailing unavailable samples in each stored case-0 curve were excluded, not converted to zeros.

## Automated checks

Eight tests passed:

1. Snapshot alignment and rejection of invalid times.
2. Diffusion energy identity and reflecting constant solution.
3. P1 affine reproduction and outside-domain mask.
4. Baseline reproduction, initial mass and single unit conversion.
5. Case-0 scalar and curve comparisons.
6. Correct case-ID matching after reversing NPZ row order.
7. Final-field export and censoring in a deliberately short run.
8. Preservation of every original notebook cell.

Run `python -m unittest discover -s tests -v` from the package folder.

Only the baseline and case 0 were freshly exported; the 1,000-case dataset was not regenerated. The tests do not certify an arbitrary rendering implementation or all future solver runs. Original h/dt refinement decisions were preserved rather than re-optimized.
