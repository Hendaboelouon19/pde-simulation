import json, struct, math, pathlib
p=pathlib.Path(__file__).with_name('eye_anatomy.glb');data=p.read_bytes()
magic,version,size=struct.unpack_from('<III',data);assert magic==0x46546c67 and version==2 and size==len(data)
n,tag=struct.unpack_from('<II',data,12);g=json.loads(data[20:20+n]);nodes={v.get('name'):v for v in g['nodes']}
required=['EyeModel','Retina','Choroid','Sclera','Macula','Fovea','Lens','Iris','Cornea','OpticNerve','OpticDisc','VitreousDomain','InjectionMarker','AnteriorExitOverlay','MacularMeasurementProxy','DrugFieldRuntime']
assert all(x in nodes for x in required)
for name in ['Retina_CutawayWedge','Choroid_CutawayWedge','Sclera_CutawayWedge']:
 assert nodes[name]['scale']==[0,0,0]
bn=20+n;length,kind=struct.unpack_from('<II',data,bn);binary=data[bn+8:bn+8+length]
def accessor(idx):
 a=g['accessors'][idx];v=g['bufferViews'][a['bufferView']];off=v.get('byteOffset',0)+a.get('byteOffset',0);fmt={5126:'f',5125:'I',5123:'H',5121:'B'}[a['componentType']];nc={'SCALAR':1,'VEC3':3}[a['type']];return list(struct.iter_unpack('<'+fmt*nc,binary[off:off+a['count']*nc*struct.calcsize(fmt)]))
prim=g['meshes'][nodes['VitreousDomain']['mesh']]['primitives'][0];points=accessor(prim['attributes']['POSITION']);inds=[v[0] for v in accessor(prim['indices'])]
# Weld coincident UV seam/pole vertices before testing closed surface edges.
weld={};mapping=[]
for point in points:
 key=tuple(round(v,9) for v in point)
 if key not in weld:weld[key]=len(weld)
 mapping.append(weld[key])
edges={};triangles=0
for i in range(0,len(inds),3):
 t=[mapping[v] for v in inds[i:i+3]]
 if len(set(t))!=3:continue
 triangles+=1
 for a,b in zip(t,t[1:]+t[:1]):key=tuple(sorted((a,b)));edges[key]=edges.get(key,0)+1
assert all(v==2 for v in edges.values()),'Vitreous proxy surface not closed'
report={'glb_version':version,'bytes':len(data),'nodes':len(g['nodes']),'meshes':len(g['meshes']),'required_named_objects':'verified','cutaway_wedges':'zero scale verified','vitreous_proxy_surface':'closed after welding UV seam/poles','vitreous_triangles':triangles,'scope':'structural checks only; not clinical anatomical validation'}
pathlib.Path(__file__).with_name('validation.json').write_text(json.dumps(report,indent=2));print(json.dumps(report))
