import csv
import json
from pathlib import Path
import sys
import tempfile
import unittest
import numpy as np
import scipy.sparse.linalg as spla
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from pde_solver import BASELINE,FIXED,assemble,build_mesh
from visualization_export import P1Sampler,snapshot_schedule,validate_export,export_dataset_case,export_run

class ExportChecks(unittest.TestCase):
 def test_snapshot_alignment_and_invalid_times(self):
  t=snapshot_schedule();self.assertEqual(t[0],0);self.assertEqual(t[-1],480)
  np.testing.assert_allclose(t/.025,np.rint(t/.025),atol=1e-9)
  with self.assertRaises(ValueError):snapshot_schedule(requested=[.033])
  with self.assertRaises(ValueError):snapshot_schedule(requested=[-1])
 def test_diffusion_energy_and_reflecting_constant(self):
  mesh=build_mesh(BASELINE['a'],.4);s=assemble(mesh,BASELINE['D'],0,0);r=mesh['nodes'][:,0]
  self.assertAlmostEqual(float(r@s['K']@r/(BASELINE['D']*s['V_mesh'])),1.,places=9)
  c=np.ones(len(r))*.1
  advanced=spla.splu((s['B']+.025*s['K']).tocsc()).solve(s['B']@c)
  np.testing.assert_allclose(c,advanced,atol=1e-11,rtol=1e-10)
 def test_p1_affine_reproduction_and_outside_mask(self):
  mesh=build_mesh(BASELINE['a'],.4);nodes=mesh['nodes'];points=np.r_[nodes,[[100,100]]]
  sampler=P1Sampler(nodes,mesh['tri'],points);values=2*nodes[:,0]+3*nodes[:,1]+1
  np.testing.assert_allclose(sampler.evaluate(values)[:-1],values,atol=1e-11)
  self.assertFalse(sampler.inside[-1])
 def test_saved_baseline_and_units_once(self):
  folder=ROOT/'examples/baseline';m=json.loads((folder/'manifest.json').read_text());validate_export(folder)
  self.assertTrue(m['verification']['mass_balance_pass']);self.assertTrue(m['verification']['final_snapshot_present'])
  self.assertAlmostEqual(m['verification']['initial_mass_ug'],500,places=9)
  c=np.fromfile(folder/m['arrays']['nodal_concentration']['file'],dtype='<f4').reshape(m['arrays']['nodal_concentration']['shape'])
  weights=np.fromfile(folder/m['arrays']['mass_weights']['file'],dtype='<f8')
  self.assertAlmostEqual(float(weights@(c[0]/1000)),FIXED['M0'],delta=1e-4)
  with (ROOT/'data/refinement_study.csv').open() as f:
   row=next(r for r in csv.DictReader(f) if r['case']=='baseline' and r['h']=='0.2' and r['dt']=='0.025')
  for k in ['T','t_half']:self.assertAlmostEqual(m['metrics'][k],float(row[k]),places=8)
 def test_case_comparison_passes(self):
  c=json.loads((ROOT/'examples/case_0/dataset_comparison.json').read_text())
  self.assertTrue(c['all_available_checks_pass']);self.assertFalse(c['source_files_modified'])
 def test_reordered_npz_case_id_matching(self):
  # Reuse the exported case result for this resolver test, avoiding another full solve.
  from unittest.mock import patch
  existing=json.loads((ROOT/'examples/case_0/manifest.json').read_text())
  with tempfile.TemporaryDirectory() as tmp:
   tmp=Path(tmp);(tmp/'exposure_dataset.csv').write_bytes((ROOT/'data/exposure_dataset.csv').read_bytes())
   with np.load(ROOT/'data/exposure_curves.npz') as a:
    order=np.arange(len(a['case_id']))[::-1]
    np.savez(tmp/'exposure_curves.npz',time_days=a['time_days'],case_id=a['case_id'][order],C_mac_ug_per_mL=a['C_mac_ug_per_mL'][order],M_ug=a['M_ug'][order])
   import shutil
   shutil.copyfile(ROOT/'examples/case_0/curves.json',tmp/'curves.json')
   with patch('visualization_export.export_run',return_value=existing):
    _,comparison=export_dataset_case(0,tmp,tmp)
   self.assertTrue(comparison['all_available_checks_pass'])
 def test_final_snapshot_not_requested_and_censoring(self):
  with tempfile.TemporaryDirectory() as tmp:
   m=export_run(output_dir=tmp,nr=10,nz=12,snapshot_times=[0],settings={'h':.8,'dt':.025,'block_days':.1,'max_days':.1})
   self.assertEqual(m['snapshot_times_days'],[0,.1]);self.assertEqual(m['metrics']['status'],'censored')
 def test_original_notebook_cells_preserved(self):
  # Original content is a byte-identical data copy; extra cells only in the new notebook.
  new=json.loads((ROOT/'PDE_solver_with_visualization_exports.ipynb').read_text())
  original=json.loads((ROOT/'data/PDE_solver_and_dataset_original.ipynb').read_text())
  self.assertEqual(new['cells'][0],original['cells'][0]);self.assertEqual(new['cells'][2:len(original['cells'])+1],original['cells'][1:])

if __name__=='__main__':unittest.main()
