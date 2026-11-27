# Half-eye v2: replacement setup

Use half_eye_v2.glb instead of the previous GLB. This is already a physically cut longitudinal half-eye mesh. Do not apply the previous additional half-eye clipping, quarter-cut logic, exploded-view positions, or material clipping planes. Reset all loaded object transforms to those stored in this file. The cornea, lens, iris and wall are assembled; do not add spacing between them.

## Coordinates
Meters. GLB Y is the optical axis (+Y anterior). GLB Z=0 is the cut plane; retained anatomical geometry lies at Z <= 0. Look from positive Z into the open face. A camera near [0,0,0.07], targeting the model center, is an initial suggestion. Fit camera bounds using anatomical meshes only, excluding simulation helpers. Rotate the common display parent about Z to place +Y anterior toward screen left; apply the same parent transform to the PDE field.

## Parts
Preserved names: EyeModel, Anatomy, Sclera, Choroid, Retina, Sclera_Main, Choroid_Main, Retina_Main, Lens, Cornea, Iris, CiliaryBody, Macula, Fovea, OpticDisc, OpticNerve and RetinalVessels. Repeated zonules and iris fibers remain independent meshes. Sclera_AnteriorContinuation closes the previously disconnected anterior silhouette. No CutawayWedge meshes are present. Full-eye mode cannot be restored by toggling wedges in this pre-cut asset; retain the old full model separately if that mode is needed.

## Simulation remains independent
VitreousDomain remains the FULL closed spheroid PDE proxy, hidden by the application's default overlay setting. Clip only its DISPLAY and the drug field to GLB Z <= 0 for the half-eye view. Do not cut the computational domain in half or turn the display plane into an elimination boundary. Simulation and measurement helper names are preserved. Set VitreousDomain and InjectionMarker visibility explicitly on load; glTF does not carry Blender hide_render reliably. The prior simulation_bridge.js parameter/coordinate helpers remain applicable, except setCutaway(): it is not used for this already cut model.

The model is illustrative anatomy, not patient segmentation or clinical anatomical validation. It contains no PDE solution. The fovea is a surface marker. The macular measurement proxy is separate from the anatomical macula. Uniform thicknesses, schematic vessels, anterior contour and surface colors are display choices. No 33Science or Sketchfab meshes/textures were copied.

## Rebuild
blender -b -t 6 -P build_half_eye.py

Source references and scope are retained in README_original.md.
