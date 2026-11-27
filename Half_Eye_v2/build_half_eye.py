import bpy, math, random, json, os
from mathutils import Vector
from math import sin, cos, pi, sqrt
OUT=os.path.dirname(os.path.abspath(__file__))
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene;scene.unit_settings.system='METRIC';scene.unit_settings.length_unit='MILLIMETERS'
def group(name,parent=None):
 o=bpy.data.objects.new(name,None);scene.collection.objects.link(o);o.parent=parent;return o
root=group('EyeModel');anatomy=group('Anatomy',root);sim=group('Simulation',root)
root['units']='meters';root['optical_axis']='local +Z anterior; -Z posterior';root['status']='Illustrative parametric anatomy; not patient-specific or clinically validated'
def material(name,color,rough=.45,alpha=1,trans=0):
 m=bpy.data.materials.new(name);m.diffuse_color=(*color,alpha);m.use_nodes=True;p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*color,1);p.inputs['Roughness'].default_value=rough;p.inputs['Alpha'].default_value=alpha;p.inputs['Transmission Weight'].default_value=trans;p.inputs['IOR'].default_value=1.336
 if alpha<1:m.surface_render_method='DITHERED'
 return m
scl=material('Sclera ivory',(.79,.76,.67));cho=material('Choroid vascular burgundy',(.19,.035,.025));ret=material('Retina warm translucent tissue',(.62,.23,.095));rpe=material('RPE brown',(.12,.055,.025));mac=material('Macula subtle ochre',(.48,.28,.055));fov=material('Foveal center',(.23,.09,.045));disc=material('Optic disc cream',(.94,.72,.44));nerve=material('Optic nerve ivory',(.78,.64,.39));iris=material('Iris blue green',(.07,.24,.26),.55);iris2=material('Iris radial variation',(.18,.34,.27));ciliary=material('Ciliary body',(.23,.055,.065));zon=material('Zonular fibers',(.8,.77,.62));lens=material('Lens clear',(.86,.94,.99),.08,.3,.7);cornea=material('Cornea clear',(.73,.90,1),.06,.15,.8);vit=material('Vitreous clear gel',(.66,.88,.96),.1,.035,.2);red=material('Retinal arteries',(.44,.025,.02));blue=material('Retinal veins',(.18,.025,.045));marker=material('Simulation injection marker',(.06,.65,.78),.25);overlay=material('Simulation target cyan',(.04,.7,.8),.3,.35)
def mesh(name,verts,faces,mat,parent=anatomy):
 me=bpy.data.meshes.new(name);me.from_pydata([tuple(.001*v for v in p) for p in verts],[],faces);me.update();o=bpy.data.objects.new(name,me);scene.collection.objects.link(o);o.parent=parent;o.data.materials.append(mat)
 for f in me.polygons:f.use_smooth=True
 return o
def patch(name,fn,nu,nv,mat,parent=anatomy):
 vs=[fn(i/nu,j/nv) for i in range(nu+1) for j in range(nv+1)];fs=[]
 for i in range(nu):
  for j in range(nv):a=i*(nv+1)+j;fs.append((a,a+1,a+nv+2,a+nv+1))
 return mesh(name,vs,fs,mat,parent)
def shell(name,B,A,thickness,theta0,mat):
 g=group(name,anatomy);g['role']='anatomy';g['illustrative_nominal_thickness_mm']=thickness
 for suffix,p0,p1 in [('Main',0,pi)]:
  n=72;m=120;verts=[];faces=[]
  for outer in [0,1]:
   for i in range(n+1):
    t=theta0+(pi-theta0)*i/n
    for j in range(m+1):p=p0+(p1-p0)*j/m;verts.append(((B+outer*thickness)*sin(t)*cos(p),(B+outer*thickness)*sin(t)*sin(p),(A+outer*thickness)*cos(t)))
  stride=(n+1)*(m+1)
  for k in [0,1]:
   for i in range(n):
    for j in range(m):a=k*stride+i*(m+1)+j;f=(a,a+1,a+m+2,a+m+1);faces.append(f if k else tuple(reversed(f)))
  for i in [0,n]:
   for j in range(m):a=i*(m+1)+j;faces.append((a,a+1,a+1+stride,a+stride))
  for j in [0,m]:
   for i in range(n):a=i*(m+1)+j;faces.append((a,a+m+1,a+m+1+stride,a+stride))
  o=mesh(name+'_'+suffix,verts,faces,mat,g);o['restore_scale']=1.0
  if suffix=='CutawayWedge':o.scale=(0,0,0);o['default_hidden_for_cutaway']=True
 return g
shell('Retina',11.275,8.89,.20,.88,ret)
shell('Choroid',11.49,9.105,.20,.88,cho)
shell('Sclera',11.70,9.315,.65,.65,scl)
def ellipsoid(name,radii,loc,mat,parent=anatomy):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=80,ring_count=48,location=tuple(x*.001 for x in loc));o=bpy.context.object;o.name=name;o.scale=tuple(x*.001 for x in radii);bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);o.data.materials.append(mat);o.parent=parent
 for p in o.data.polygons:p.use_smooth=True
 return o
v=ellipsoid('VitreousDomain',(11.275,11.275,8.89),(0,0,0),vit,sim);v['role']='closed full-spheroid PDE proxy, not lens-subtracted anatomical cavity';v['a_mm']=8.89;v['b_mm']=11.275;v['source']='Lamirande Table 1; full spheroid adaptation from methodology';v.hide_render=True
ellipsoid('Lens',(4.695,4.695,1.9545),(0,0,8.65),lens)
patch('Cornea',lambda u,v:(6.1*sin(u*pi/2)*cos(v*2*pi),6.1*sin(u*pi/2)*sin(v*2*pi),10.9+3.0*cos(u*pi/2)),42,128,cornea)
patch('Iris',lambda u,v:((1.7+3.75*u)*cos(v*2*pi),(1.7+3.75*u)*sin(v*2*pi),10.98-.10*u),12,160,iris)
def tube(name,points,radius,mat,parent=anatomy):
 cu=bpy.data.curves.new(name,'CURVE');cu.dimensions='3D';cu.resolution_u=8;cu.bevel_depth=radius*.001;cu.bevel_resolution=3;s=cu.splines.new('POLY');s.points.add(len(points)-1)
 for p,co in zip(s.points,points):p.co=(*[q*.001 for q in co],1)
 ob=bpy.data.objects.new(name,cu);scene.collection.objects.link(ob);ob.parent=parent;ob.data.materials.append(mat);return ob
for i in range(100):
 p=i*2*pi/100;tube('IrisRadial_%03d'%i,[((1.8+3.45*j/10)*cos(p+.01*sin(j)),(1.8+3.45*j/10)*sin(p+.01*sin(j)),11.0-.1*j/10) for j in range(11)],.012,iris2)
patch('CiliaryBody',lambda u,v:((5.7+.65*cos(u*2*pi))*cos(v*2*pi),(5.7+.65*cos(u*2*pi))*sin(v*2*pi),8.7+.85*sin(u*2*pi)),24,128,ciliary)
for i in range(64):
 p=i*2*pi/64;tube('Zonule_%02d'%i,[(4.63*cos(p),4.63*sin(p),8.65),(5.35*cos(p),5.35*sin(p),9.0),(5.7*cos(p),5.7*sin(p),9.2)],.025,zon)
def rz(x,y,offset=0):return -8.89*sqrt(max(.001,1-(x*x+y*y)/11.275**2))+offset
def fundus_patch(name,cx,cy,rx,ry,mat,lift=.02):
 return patch(name,lambda u,v:(cx+rx*u*cos(v*2*pi),cy+ry*u*sin(v*2*pi),rz(cx+rx*u*cos(v*2*pi),cy+ry*u*sin(v*2*pi),lift)),24,100,mat)
fundus_patch('Macula',-1.8,1.0,2.5,2.3,mac);fundus_patch('Fovea',-1.8,1.0,.7,.65,fov,.035)
fundus_patch('OpticDisc',2.9,1.0,.8,1.0,disc,.04)
tube('OpticNerve',[(2.9,1,-9.2),(3.1,1,-11.0),(4,1.5,-14.0),(4.7,1.8,-17)],1.45,nerve)
# Schematic major vascular arcades, attached to retina and routed around macula.
vasc=group('RetinalVessels',anatomy)
for side in [-1,1]:
 for kind,rad,mat in [('Artery',.055,red),('Vein',.075,blue)]:
  for direction in [-1,1]:
   pts=[]
   for j in range(51):
    t=j/50;x=2.9+direction*6.0*t;y=1+side*(7.0*t-2*t*t)+(0.3 if kind=='Vein' else 0);pts.append((x,y,rz(x,y,.075)))
   tube(f'{kind}_arcade_{side}_{direction}',pts,rad,mat,vasc)
   for k in [.35,.58,.76]:
    base=pts[int(k*50)];branch=[]
    for j in range(16):t=j/15;x=base[0]+direction*1.6*t;y=base[1]+side*1.7*t;branch.append((x,y,rz(x,y,.07)))
    if branch[-1][0]**2+branch[-1][1]**2<11.0**2:tube(f'{kind}_branch_{side}_{direction}_{k}',branch,rad*.5,mat,vasc)
target=fundus_patch('MacularMeasurementProxy',0,0,1.5,1.5,overlay,.05);target.parent=sim;target.scale=(0,0,0);target['role']='methodology posterior-axis patch; NOT anatomical macula boundary';target['restore_scale']=1.0
inj=ellipsoid('InjectionMarker',(.18,.18,.18),(2.81875,0,0),marker,sim);inj['rho']=.25;inj['q']=0;inj['role']='simulation marker, not anatomy';inj.hide_render=True
patch('AnteriorExitOverlay',lambda u,v:(11.275*sin(u*math.acos(.8))*cos(v*2*pi),11.275*sin(u*math.acos(.8))*sin(v*2*pi),8.89*cos(u*math.acos(.8))),24,96,overlay,sim).scale=(0,0,0)
group('DrugFieldRuntime',sim)['role']='empty anchor; website must supply PDE concentration field'
for o in list(bpy.data.objects):
 if o.type=='CURVE':
  bpy.context.view_layer.objects.active=o;o.select_set(True);bpy.ops.object.convert(target='MESH');o.select_set(False)

# Smooth anterior scleral continuation to the corneal limbus.
def collar(u,v):
    t=u; r0=12.35*sin(.65); z0=9.965*cos(.65)
    r=(1-t)*r0+t*6.1+.18*sin(pi*t)
    z=(1-t)*z0+t*10.9
    return (r*cos(pi*v),r*sin(pi*v),z)
o=patch('Sclera_AnteriorContinuation',collar,24,96,scl,bpy.data.objects['Sclera'])
mod=o.modifiers.new('Wall thickness','SOLIDIFY');mod.thickness=.00040
bpy.context.view_layer.objects.active=o;bpy.ops.object.modifier_apply(modifier=mod.name)
# Anatomical meshes occupy precisely the same retained longitudinal half.
import bmesh
for o in list(bpy.data.objects):
    if o.type!='MESH': continue
    p=o
    while p and p!=anatomy:p=p.parent
    if p!=anatomy:continue
    if o.name=='Cornea':
        mod=o.modifiers.new('Corneal wall','SOLIDIFY');mod.thickness=.00045
        bpy.context.view_layer.objects.active=o;bpy.ops.object.modifier_apply(modifier=mod.name)
    bm=bmesh.new();bm.from_mesh(o.data)
    # Convert global half-plane to each object's local coordinate system.
    inv=o.matrix_world.inverted();co=inv@Vector((0,0,0));no=(o.matrix_world.to_3x3().transposed()@Vector((0,1,0))).normalized()
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=1e-8)
    result=bmesh.ops.bisect_plane(bm,geom=list(bm.verts)+list(bm.edges)+list(bm.faces),dist=1e-8,plane_co=co,plane_no=no,clear_inner=True,clear_outer=False)
    edges=[e for e in bm.edges if e.is_boundary and all(abs((o.matrix_world@v.co).y)<1e-7 for v in e.verts)]
    if edges:
        filled=bmesh.ops.holes_fill(bm,edges=edges,sides=0)
        for f in filled.get('faces',[]):f.smooth=False
    if bm.faces:bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(o.data);bm.free();o.data.update()
    o['geometry_mode']='true longitudinal half; Blender Y >= 0; GLB Z <= 0'
# Less glass-like display material improves legibility of the lens section.
lmat=bpy.data.materials['Lens clear'];pp=lmat.node_tree.nodes.get('Principled BSDF')
pp.inputs['Base Color'].default_value=(.75,.83,.64,1);pp.inputs['Alpha'].default_value=.82;pp.inputs['Transmission Weight'].default_value=.15
root['geometry_mode']='PRE-CUT HALF EYE: disable website clipping/exploded offsets'
root['cut_plane_gltf']='Z=0, retain Z <= 0; optical axis remains Y'
root['recommended_camera_gltf']='[0,0,0.07], target [0,0,0]; choose screen roll to orient anterior left'

scene.world.color=(.13,.13,.13)
def camera(loc,target):
 bpy.ops.object.camera_add(location=loc);c=bpy.context.object;c.name='PreviewCamera';c.rotation_euler=(Vector(target)-c.location).to_track_quat('-Z','Y').to_euler();c.data.type='ORTHO';c.rotation_euler.rotate_axis('Z',-pi/2);c.data.ortho_scale=.041;c.data.clip_start=.0001;c.data.clip_end=10;scene.camera=c
camera((.008,-.070,.012),(0,0,-.001))
for loc,power,size in [((.03,-.035,.05),.024,.035),((-.03,-.01,.025),.014,.025),((.01,.035,-.01),.020,.03)]:
 bpy.ops.object.light_add(type='AREA',location=loc);l=bpy.context.object;l.data.energy=power;l.data.shape='DISK';l.data.size=size;l.rotation_euler=(-l.location).to_track_quat('-Z','Y').to_euler()
scene.render.engine='CYCLES';scene.cycles.samples=64;scene.cycles.use_denoising=False;scene.render.resolution_x=1200;scene.render.resolution_y=1000;scene.render.resolution_percentage=100;scene.render.image_settings.file_format='PNG';scene.render.film_transparent=True
scene.view_settings.view_transform='AgX'
bpy.ops.wm.save_as_mainfile(filepath=OUT+'/half_eye_v2.blend')
bpy.ops.object.select_all(action='DESELECT')
for o in bpy.data.objects:
 if o.type not in ['CAMERA','LIGHT']:o.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT+'/half_eye_v2.glb',export_format='GLB',use_selection=True,export_extras=True,export_yup=True,export_apply=True)
objects=[{'name':o.name,'type':o.type,'parent':o.parent.name if o.parent else None,'extras':{k:o[k] for k in o.keys()}} for o in bpy.data.objects if o.type not in ['CAMERA','LIGHT']]
with open(OUT+'/object_manifest.json','w') as f:json.dump({'units':'meters','blender_axis':'+Z anterior','gltf_axis':'+Y anterior; Blender Y maps to glTF -Z','objects':objects},f,indent=2)
scene.render.filepath=OUT+'/preview.png';bpy.ops.render.render(write_still=True)
print('EYE_EXPORT_COMPLETE')
