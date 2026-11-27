# Editable eye anatomy for drug-transport visualization

## Files
- eye_anatomy.glb: independently named meshes/groups, PBR materials, meter units.
- eye_anatomy.blend: editable source with preview camera and lights.
- build_eye.py: reproducible procedural Blender 4.3 builder.
- object_manifest.json: object hierarchy, roles and coordinate information.
- simulation_bridge.js: Three.js integration helpers (not a PDE solver).
- preview.png: Blender render, not generated artwork.

## Scope and accuracy
This is a newly constructed, illustrative parametric eye, not an extracted copy of either reference website. It is not a segmented patient scan, a histological reconstruction or a clinically validated anatomical asset. The overall topology follows eye anatomy: cornea in front of iris, biconvex lens behind iris, zonules to the ciliary body, nested retinal/choroidal/scleral wall, macula on the inner posterior surface, optic disc separate from macula, major schematic vascular arcades and optic nerve.

The anatomical objects are display geometry. The closed VitreousDomain is the FULL SPHEROID PROXY in the discussed methodology, not a lens-subtracted anatomical vitreous mesh. It can overlap the anatomical lens. Never describe it as exact cavity segmentation or use all the decorative tissue meshes as an automatically valid FEM volume. Generate your computational mesh separately and register coordinates. Tissue thicknesses, colors, curvature, vessel paths, anterior chamber layout and many placements are illustrative design choices, not measured patient data or paper-validated parameters. No aqueous fluid mesh, full retinal microstructure, ILM/RPE layer, ocular muscle or histological foveal pit is provided. Fovea is a selectable surface marker. This file is a starting asset requiring anatomical review for publication-grade use.

## Source-grounded dimensions and distinctions
- Lamirande et al. 2024 Table 1, PDF page 3: source equatorial a = 11.275 mm; source axial b = 8.89 mm. The methodology reverses these symbol names. The VitreousDomain uses these two semi-axes without subtracting the lens, per methodology.
- Lens equatorial diameter 9.39 mm from Table 1. Lens thickness 3.909 mm from Supplement S1.2. Ellipsoid lens shape/placement here are simplified.
- Cleveland Clinic macula anatomy section: slightly oval, approximately 5 mm across. Macula object is a curved 5 x 4.6 mm illustrative surface highlight, not a separate floating organ.
- Webvision overview: optic disc approximately 2 x 1.5 mm and fovea about 4.5–5 mm from disc. Our display disc is 2 x 1.6 mm; center separation from macular center is 4.7 mm in transverse coordinates. This is not an anatomical registration or geodesic measurement.
- Uniform display layer thickness choices: retina 0.20 mm, choroid 0.20 mm, sclera 0.65 mm. These are illustrative nominal values, not fitted parameters. Spatial variation is omitted.

Sources:
https://people.maths.ox.ac.uk/maini/PKM%20publications/537.pdf#page=3
https://people.maths.ox.ac.uk/maini/PKM%20publications/537_supp1.pdf#page=5
https://my.clevelandclinic.org/health/body/23185-macula
https://www.webvision.pitt.edu/book/part-i-foundations/simple-anatomy-of-the-retina/
Visual reference only: https://33science.com/eye-3d-model/

## Independent control
Main tissue groups are Retina, Choroid and Sclera. Each contains Main and CutawayWedge meshes. CutawayWedge nodes have ZERO scale by default, which is portable in glTF. Restore their scale to (1,1,1) for a closed wall. This avoids relying on Blender visibility flags that glTF may discard. The retina does not cover the full anterior globe; its anterior termination is simplified. Lens, Iris, Cornea, CiliaryBody, Macula, Fovea, OpticDisc, OpticNerve and VitreousDomain are separately named. Zonule_* and IrisRadial_* fibers have individual meshes. RetinalVessels is a group of individually named vessels.

Simulation objects are under Simulation: InjectionMarker, VitreousDomain, MacularMeasurementProxy, AnteriorExitOverlay and DrugFieldRuntime. Boundary and measurement overlays have zero scale by default. Restore scale only when needed. DrugFieldRuntime is an empty parent: NO fabricated drug cloud or PDE solution is included.

## Coordinate and PDE coupling
Blender: +Z anterior, -Z posterior; X/Y transverse. Coordinates in meters.
GLB: +Y anterior, -Y posterior; X/Z transverse, due to standard Blender glTF Y-up export.
Convert a PDE point in cylindrical mm coordinates to GLB local meters:
 x = 0.001*r*cos(phi)
 y = 0.001*z
 z = -0.001*r*sin(phi)
Then apply the EyeModel world matrix if the model was moved or scaled.

Current axisymmetric output C(r,z,t) revolves around GLB Y. Off-axis initial conditions in that model are angularly averaged and may appear ring-like. A localized arbitrary 3D cloud needs a fully 3D solver. The displayed anatomical macula is off-axis; MacularMeasurementProxy is the methodology's on-axis posterior patch of radius 1.5 mm, NOT the anatomical macula boundary.

VitreousDomain baseline: axial semi-axis 8.89 mm and equatorial semi-axis 11.275 mm. Its mesh is a closed triangulated surface, not a tetrahedral FEM mesh. Changing its shape requires updated solver geometry and results. Merely stretching the GLB does not solve a changed PDE. Permeability and diffusivity belong to solver parameters; they do not alter anatomical appearance by themselves.

For concentration rendering, use sampled solver values on a volume texture or vertices of an independent slice mesh. Show units and a fixed concentration scale when comparing scenarios. The scalar exposure-duration ML surrogate cannot generate concentration fields. simulation_bridge.js contains coordinate/control helpers only and does not fabricate concentrations.

## Rebuild
blender -b -t 6 -P build_eye.py

## Reuse
The new mesh and accompanying code can be used and modified in your project. No mesh, texture or code was copied from Sketchfab or 33Science. Keep the references and illustrative-model limitations when sharing academic results.
