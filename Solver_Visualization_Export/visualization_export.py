"""Versioned FEM-to-web export. No fitted/procedural concentration fields.

CLI:
 python visualization_export.py --output exports/baseline
 python visualization_export.py --case-id 0 --data-dir data --output exports/case_0
"""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
from pathlib import Path
import platform
import sys

import numpy as np
import scipy
from scipy.spatial import Delaunay

from pde_solver import BASELINE, FIXED, RANGES, simulate
FORMAT_VERSION = 'eye-pde-spatial/1.0'
PRODUCTION = {'h': 0.2, 'dt': 0.025}


def save_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2, allow_nan=False), encoding='utf-8')


def snapshot_schedule(dt=0.025, max_days=480.0, requested=None):
    """Return actual solver-step times, including 0 and requested final limit.

    Explicit requested times must align to dt; they are not silently rounded.
    The default uses .05 d up to 1 d, .25 up to 10 d, 1 up to 60 d,
    2 up to 120 d and 4 up to 480 d. Only reached frames are exported.
    """
    if not np.isfinite(dt) or dt <= 0 or not np.isfinite(max_days) or max_days <= 0:
        raise ValueError('dt and max_days must be finite and positive')
    if requested is None:
        times = np.r_[np.arange(0, 1.00001, .05), np.arange(1.25, 10.00001, .25),
                      np.arange(11, 61, 1), np.arange(62, 121, 2), np.arange(124, 481, 4)]
        times = times[times <= max_days + 1e-9]
    else:
        times = np.asarray(requested, dtype=float)
        if times.ndim != 1 or not np.isfinite(times).all() or np.any(times < 0) or np.any(times > max_days + 1e-9):
            raise ValueError('Snapshot times must be finite, nonnegative and within max_days')
    times = np.r_[0, times, max_days]
    steps = np.rint(times / dt).astype(np.int64)
    if not np.allclose(steps * dt, times, rtol=0, atol=1e-8):
        raise ValueError('Every snapshot time and max_days must align with dt')
    return np.unique(steps) * dt


class P1Sampler:
    """Locate points in the SAME triangulation and evaluate barycentric P1 values."""
    def __init__(self, nodes, triangles, points):
        self.points = np.asarray(points, dtype=float)
        locator = Delaunay(nodes)
        # Delaunay is used only as a locator after checking connectivity equality.
        # Never silently interpolate across a different diagonal/triangulation.
        expected = {tuple(sorted(t)) for t in np.asarray(triangles)}
        located = {tuple(sorted(t)) for t in locator.simplices}
        if expected != located:
            raise ValueError('Point locator does not reproduce the FEM connectivity')
        simplex = locator.find_simplex(self.points)
        self.inside = simplex >= 0
        transforms = locator.transform[simplex[self.inside]]
        b = np.einsum('nij,nj->ni', transforms[:, :2, :],
                      self.points[self.inside] - transforms[:, 2, :])
        self.weights = np.c_[b, 1 - b.sum(axis=1)]
        self.vertices = locator.simplices[simplex[self.inside]]

    def evaluate(self, nodal_values):
        # Outside values are placeholders; always consume with the explicit mask.
        out = np.zeros(len(self.points), dtype=np.float64)
        out[self.inside] = np.einsum('ni,ni->n', nodal_values[self.vertices], self.weights)
        return out


def write_array(folder, filename, values, dtype, units, axes):
    arr = np.ascontiguousarray(values, dtype=np.dtype(dtype))
    arr.tofile(folder / filename)
    return {'file': filename, 'dtype': arr.dtype.str, 'shape': list(arr.shape),
            'order': 'C', 'axes': axes, 'units': units, 'bytes': arr.nbytes,
            'sha256': hashlib.sha256((folder / filename).read_bytes()).hexdigest()}


def validate_inputs(params):
    if set(params) != set(BASELINE):
        raise ValueError('Exactly six inputs required: ' + ', '.join(BASELINE))
    for key, value in params.items():
        if isinstance(value, bool) or not np.isfinite(value) or not RANGES[key]['lo'] <= value <= RANGES[key]['hi']:
            raise ValueError(f'{key} outside the study range: {value}')


def export_run(params=None, output_dir='exports/baseline', *, snapshot_times=None,
               nr=112, nz=160, case_id=None, settings=None):
    """Run unchanged scientific model once; export nodal and display fields.

    Parameters may be loaded from a CSV row (which has rounded decimal values).
    Production settings are defaults, not silently changed for rendering quality.
    """
    params = {k: float(v) for k, v in (BASELINE if params is None else params).items()}
    validate_inputs(params)
    if not isinstance(nr, int) or not isinstance(nz, int) or min(nr, nz) < 3:
        raise ValueError('Display grid sizes must be integers >= 3')
    config = {'h': .2, 'dt': .025, 'block_days': 120., 'max_days': 480.}
    if settings:
        if set(settings) - set(config):
            raise ValueError('Unknown solver setting')
        config.update(settings)
    if config['block_days'] > config['max_days'] or abs(config['max_days'] / config['block_days'] - round(config['max_days'] / config['block_days'])) > 1e-9:
        raise ValueError('max_days must be an integer multiple of block_days')
    for key in ['block_days', 'max_days']:
        if abs(config[key] / config['dt'] - round(config[key] / config['dt'])) > 1e-8:
            raise ValueError(key + ' must align with the solver time step')
    schedule = snapshot_schedule(config['dt'], config['max_days'], snapshot_times)
    store_every = max(1, round(.5 / config['dt']))
    result = simulate(**params, **config, snapshots=schedule, store_every=store_every)
    folder = Path(output_dir).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    times = np.array(sorted(result['fields']), dtype=np.float64)
    fields = np.stack([result['fields'][t] for t in times])  # already µg/mL
    if not np.isfinite(fields).all():
        raise ValueError('Solver produced nonfinite field values')
    mesh = result['mesh']
    nodes, triangles = mesh['nodes'], mesh['tri']
    r = np.linspace(0, FIXED['b'], nr)
    z = np.linspace(-params['a'], params['a'], nz)
    rr, zz = np.meshgrid(r, z, indexing='xy')
    sampler = P1Sampler(nodes, triangles, np.c_[rr.ravel(), zz.ravel()])
    grid = np.stack([sampler.evaluate(c).reshape(nz, nr) for c in fields])
    # Check the interpolation at mesh nodes before exporting Float32 display data.
    at_nodes = P1Sampler(nodes, triangles, nodes)
    if not at_nodes.inside.all():
        raise ValueError('Point locator rejected a FEM node')
    nodal_error = max(float(np.max(np.abs(at_nodes.evaluate(c)-c))) for c in fields)
    # Independent mass-integration weights are exported to let the consumer verify units.
    from pde_solver import assemble
    s = assemble(mesh, params['D'], params['P_ant'], params['P_post'])
    initial_mass = float(s['wM'] @ (fields[0] / 1000.))
    arrays = {}
    def add(name, filename, values, dtype, units, axes):
        arrays[name] = write_array(folder, filename, values, dtype, units, axes)
    add('nodes', 'nodes_rz_mm.bin', nodes, '<f8', 'mm', ['node','coordinate_r_z'])
    add('triangles', 'triangles.bin', triangles, '<i4', 'zero-based node index', ['triangle','vertex'])
    add('nodal_concentration', 'nodal_concentration_ug_per_mL.bin', fields, '<f4', 'µg/mL', ['time','node'])
    add('grid_concentration', 'grid_concentration_ug_per_mL.bin', grid, '<f4', 'µg/mL', ['time','axial_z','radial_r'])
    add('grid_inside_mask', 'grid_inside_mask.bin', sampler.inside.reshape(nz,nr), '|u1', '1=inside FEM mesh, 0=outside', ['axial_z','radial_r'])
    add('mass_weights', 'mass_weights_mm3.bin', s['wM'], '<f8', 'mm³', ['node'])
    add('target_weights', 'target_weights_mm2.bin', s['wmac'], '<f8', 'mm²', ['node'])
    boundaries = {'edges': mesh['bedges'].tolist(), 'classification': mesh['kind'].tolist(),
                  'target_proxy_edge_mask': mesh['is_mac'].astype(int).tolist(),
                  'target_proxy_area_mm2': float(s['A_mac']),
                  'definitions': {'axis':'r=0, symmetry', 'lens':'z>0 and r<=R_L, zero normal flux (outer-surface proxy)',
                                  'ant':'remaining outer surface with z>=alpha*a, Robin P_ant',
                                  'post':'remaining outer surface, Robin P_post'},
                  'classification_precedence':['axis','lens','ant','post']}
    save_json(folder/'boundaries.json', boundaries)
    # Full integration-step curves preserve exposure threshold crossing resolution.
    curves={'time_days':result['t_full'].tolist(),'target_proxy_ug_per_mL':result['Cmac_full'].tolist(),
            'mass_ug':result['M_full'].tolist()}
    save_json(folder/'curves.json',curves)
    metrics={k:result[k] for k in ['T','t_half','t_entry','t_exit','n_intervals','status','horizon','E_mass_max','min_rel_c','c_max_end','n_nodes','n_steps','runtime']}
    # JSON has no NaN; unresolved scalar quantities are null, never false zero.
    metrics={k:(None if isinstance(v,(float,np.floating)) and not np.isfinite(v) else v) for k,v in metrics.items()}
    checks={'initial_mass_ug':initial_mass,'initial_mass_abs_error_ug':abs(initial_mass-FIXED['M0']),
            'mass_balance_relative_error_max':result['E_mass_max'],
            'mass_balance_tolerance_relative':.001,'mass_balance_pass':bool(result['E_mass_max']<.001),
            'strictly_increasing_snapshot_times':bool(np.all(np.diff(times)>0)),
            'initial_snapshot_present':bool(times[0]==0),
            'final_snapshot_present':bool(np.isclose(times[-1],result['t_full'][-1])),
            'p1_nodal_reproduction_max_abs_error_ug_per_mL':nodal_error,
            'minimum_exported_nodal_concentration_ug_per_mL':float(fields.min()),
            'minimum_exported_display_concentration_ug_per_mL':float(grid.min()),
            'relative_negativity_diagnostic':result['min_rel_c'],
            'all_fields_finite':True,'negative_values_clipped':False}
    run_id=hashlib.sha256(json.dumps({'params':params,'fixed':FIXED,'config':config,'version':FORMAT_VERSION},sort_keys=True).encode()).hexdigest()[:16]
    manifest={'format_version':FORMAT_VERSION,'run_id':run_id,'case_id':case_id,
        'provenance':'Existing axisymmetric P1 FEM solver; no scientific-model changes',
        'inputs':params,'fixed_parameters':FIXED,'study_input_ranges':RANGES,
        'parameter_units':{'a':'mm','b':'mm','R_L':'mm','D':'mm²/day','P_ant':'mm/day','P_post':'mm/day','rho':'dimensionless','q':'dimensionless','alpha':'dimensionless','M0':'µg','sigma':'mm','r_mac':'mm','C_ref':'µg/mL'},
        'units':{'length':'mm','time':'day','mass':'µg','concentration':'µg/mL','internal_solver_concentration':'µg/mm³'},
        'numerics':{**config,'method':'axisymmetric P1 FEM; consistent mass; backward Euler; sparse LU'},
        'geometry':{'domain':'r>=0; r²/b²+z²/a²<1; full spheroid',
                    'lens':'Reflecting outer-surface proxy; protruding anatomical lens is NOT subtracted',
                    'target_proxy':'posterior z<0, r<=1.5 mm; not the offset anatomical macula',
                    'b_mm':FIXED['b'],'a_mm':params['a']},
        'snapshot_times_days':times.tolist(),'display_grid':{'nr':nr,'nz':nz,'r_mm':r.tolist(),'z_mm':z.tolist(),
            'interpolation':'P1 barycentric interpolation on original FEM connectivity',
            'outside_values':'Zero placeholders; consume with explicit inside mask; do not extrapolate'},
        'arrays':arrays,'boundaries_file':'boundaries.json','curves_file':'curves.json',
        'metrics':metrics,'verification':checks,
        'web_mapping':{'x_model_m':'0.001*r*cos(phi)','y_model_m':'0.001*z','z_model_m':'-0.001*r*sin(phi)',
                       'optical_axis':'GLB Y, positive anterior',
                       'half_eye':'Clip visualization only; retain full-domain solve and normalization',
                       'source':'Angularly averaged off-axis bolus revolves into a ring',
                       'time_interpolation':'Linear in concentration between bracketing frames; display approximation',
                       'negative_display_handling':'Values are preserved; any rendering clamp must be documented and must not modify scientific results'},
        'software':{'python':platform.python_version(),'numpy':np.__version__,'scipy':scipy.__version__}}
    save_json(folder/'manifest.json', manifest)
    validate_export(folder)
    return manifest


def validate_export(folder):
    folder=Path(folder);m=json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
    report={}
    for name,desc in m['arrays'].items():
        path=folder/desc['file'];expected=int(np.prod(desc['shape']))*np.dtype(desc['dtype']).itemsize
        if path.stat().st_size!=expected or expected!=desc['bytes']:
            raise ValueError('Invalid byte count for '+name)
        if hashlib.sha256(path.read_bytes()).hexdigest()!=desc['sha256']:
            raise ValueError('Checksum mismatch: '+name)
        values=np.fromfile(path,dtype=desc['dtype'])
        if not np.isfinite(values).all():raise ValueError('Nonfinite array: '+name)
        report[name]={'bytes':expected,'shape':desc['shape'],'valid':True}
    if not np.all(np.diff(m['snapshot_times_days'])>0):raise ValueError('Invalid times')
    save_json(folder/'array_validation.json',report)
    return report


def export_dataset_case(case_id, data_dir='data', output_dir=None, **export_options):
    """Resolve CSV and NPZ independently by explicit case ID, export and compare."""
    data=Path(data_dir)
    with (data/'exposure_dataset.csv').open(newline='',encoding='utf-8-sig') as f:
        matches=[r for r in csv.DictReader(f) if int(r['case_id'])==int(case_id)]
    if len(matches)!=1:raise ValueError('case_id must identify exactly one CSV row')
    row=matches[0];params={k:float(row[k]) for k in BASELINE}
    folder=Path(output_dir or f'exports/case_{case_id}')
    manifest=export_run(params,folder,case_id=int(case_id),**export_options)
    new=json.loads((folder/'curves.json').read_text())
    comparisons={}
    for actual,stored in [('T','T_days'),('t_half','t_half'),('t_entry','t_entry'),('t_exit','t_exit')]:
        value=manifest['metrics'][actual];reference=float(row[stored])
        if value is None or not np.isfinite(reference):
            comparisons[actual]={'available':False};continue
        # CSV retains 8 significant digits, so allow combined input/output rounding.
        tolerance=2e-5+2e-6*abs(reference)
        comparisons[actual]={'new':value,'stored':reference,'absolute_error':abs(value-reference),
                              'tolerance':tolerance,'pass':bool(abs(value-reference)<=tolerance)}
    with np.load(data/'exposure_curves.npz',allow_pickle=False) as arrays:
        ids=np.flatnonzero(arrays['case_id']==int(case_id))
        if len(ids)!=1:raise ValueError('case_id must identify exactly one NPZ row')
        i=int(ids[0]);tt=arrays['time_days']
        for key,new_key in [('C_mac_ug_per_mL','target_proxy_ug_per_mL'),('M_ug','mass_ug')]:
            source=arrays[key][i]
            finite=np.isfinite(source)&np.isfinite(tt)
            valid=finite&(tt>=new['time_days'][0])&(tt<=new['time_days'][-1]+1e-9)
            if not valid.any():raise ValueError('No overlapping finite curve samples')
            old=source[valid];fresh=np.interp(tt[valid],new['time_days'],new[new_key])
            tol=1e-6+2e-5*np.abs(old)
            comparisons[key]={'overlapping_samples':int(valid.sum()),'unavailable_samples':int((~finite).sum()),
                'max_absolute_error':float(np.max(np.abs(fresh-old))),
                'comparison':'abs(error) <= 1e-6 + 2e-5*abs(stored), allowing Float32 and CSV input rounding',
                'pass':bool(np.all(np.abs(fresh-old)<=tol))}
    comparison={'case_id':int(case_id),'csv_decimal_precision':'8 significant digits in supplied notebook export',
                'case_matching':'Explicit case_id in CSV and NPZ; no row-position assumption',
                'source_files_modified':False,'comparisons':comparisons,
                'all_available_checks_pass':all(c.get('pass',False) for c in comparisons.values())}
    save_json(folder/'dataset_comparison.json',comparison)
    return manifest,comparison


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case-id',type=int)
    parser.add_argument('--data-dir',default='data')
    parser.add_argument('--output',default=None)
    args=parser.parse_args()
    if args.case_id is None:
        m=export_run(output_dir=args.output or 'exports/baseline');print(json.dumps(m['metrics'],indent=2))
    else:
        m,c=export_dataset_case(args.case_id,args.data_dir,args.output);print(json.dumps(c,indent=2))
