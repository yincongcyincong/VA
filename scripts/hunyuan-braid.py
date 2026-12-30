"""Extract Bai Ning's painted shoulder braid and attach it to her head in three outfits."""

import argparse
import importlib.util
from pathlib import Path

import cv2
import numpy as np
from scipy.interpolate import CubicSpline
from scipy.spatial import cKDTree

spec = importlib.util.spec_from_file_location("hair", Path(__file__).with_name("hunyuan-hair.py"))
hair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hair)
smooth = hair.smooth

# Nape, shoulder and front lock in the clothed model's millimetres.
GUIDE = np.array([
    [6, 1518, -55], [43, 1497, -30], [61, 1485, 18],
    [71, 1452, 71], [80, 1412, 103], [92, 1368, 119],
    [102, 1321, 124], [105, 1276, 123], [100, 1224, 117],
], dtype=float)
FILES = ("Bai-Ning.vrm", "Swimwear/Bai-Ning-Swim.vrm", "Pearl-Lace-Fit/Bai-Ning-Pearl.vrm")


def _lapel(x, y):
    """Braid footprint including the dark fringe at the collar and loose tip."""
    heights = [1188, 1205, 1250, 1320, 1400, 1440, 1460, 1482]
    inside = np.interp(y, heights, [78, 72, 45, 26, 24, 23, 12, 8])
    outside = np.interp(y, heights, [125, 131, 132, 130, 114, 101, 82, 40])
    return (smooth(inside-9, inside, x)*smooth(outside+9, outside, x)
            * smooth(1187, 1198, y)*smooth(1486, 1476, y))


def restore_collar(a):
    """Mirror the clear lapel at the painted lock only, retaining its skin weights."""
    g = a.g
    parts = g["meshes"][0]["primitives"]
    body = parts[0]
    at = body["attributes"]
    v = a.read(at["POSITION"])*1000
    if len(v) != 109837:
        raise ValueError("Expected the original Bai-Ning robe")
    x,y,z = v.T
    raw,_ = hair.image_bytes(a, g["materials"][body["material"]])
    tex = cv2.imdecode(np.frombuffer(raw, np.uint8), 1)[:, :, ::-1]
    uv = a.read(at["TEXCOORD_0"])
    u,t = np.minimum((uv * tex.shape[1::-1]).astype(int), np.array(tex.shape[1::-1])-1).T
    rgb = tex[t,u] * a.read(at["COLOR_0"])[:,:3]**.45
    ax = np.interp(y, [1210,1300,1350,1400,1455,1475], [100,102,93,75,52,28])
    width = np.interp(y,[1210,1300,1410,1460,1475],[17,29,37,41,25])
    m = smooth(width+10,width-4,abs(x-ax))*smooth(1215,1248,y)*smooth(0,26,z)
    m *= smooth(9,19,x)
    # Preserve the source UV islands by rasterizing the opposite lapel per texel.
    cloth = hair.cloth
    front, _ = cloth.project(a, body, hair.image_bytes, front=True)
    rows, cols = np.mgrid[:int((cloth.TOP-1150)*cloth.RATE), :int(210*cloth.RATE)]
    dx, dy = cols/cloth.RATE-30, cloth.TOP-rows/cloth.RATE
    atlas = cloth.mix(cloth.sample(front, dx, dy), cloth.sample(front, -dx, dy),
                      _lapel(dx, dy)).round().clip(0,255).astype('uint8')
    tris = a.read(body["indices"]).reshape(-1,3)
    cover = _lapel(x,y)*smooth(-2,18,z)
    replace = cover[tris].max(1)>0
    region = np.unique(tris[replace])
    left = np.flatnonzero((x<0)&(y>1180)&(abs(x)<180)&(z>-16))
    mirror = v[region]*[-1.,1.,1.]
    d,i = cKDTree(v[left]*[1,1,.28]).query(mirror*[1,1,.28], k=4)
    w = 1/(1+d*d)
    w /= w.sum(1)[:,None]
    src = left[i]
    z[region] += cover[region]*np.minimum(0,(z[src]*w).sum(1)-z[region])
    a.replace(at["POSITION"],v/1000)
    body["indices"] = a.append(tris[~replace].reshape(-1,1),"SCALAR",component=5125)
    patch = {k:a.append(a.read(at[k])[region],g["accessors"][at[k]]["type"],
                       bounds=k=="POSITION",component=5123 if k=="JOINTS_0" else 5126)
             for k in ("POSITION","NORMAL","JOINTS_0","WEIGHTS_0")}
    uv = np.column_stack((x[region]+30, cloth.TOP-y[region]))*cloth.RATE+.5
    patch["TEXCOORD_0"] = a.append(uv/atlas.shape[1::-1], "VEC2")
    mat = cloth.add_material(a, atlas, "Left lapel", True)
    ind = a.append(np.searchsorted(region,tris[replace]).reshape(-1,1),"SCALAR",component=5125)
    parts.append(dict(attributes=patch,indices=ind,material=mat))
    dark = (m>.66)&(rgb.max(1)<82)&(np.ptp(rgb,axis=1)<24)
    if dark.sum()<100:
        raise ValueError("Shoulder hair samples not found")
    return v[dark],rgb[dark]


def unlit(g,name):
    g["materials"].append(dict(name=name,doubleSided=True,
        pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=1),
        extensions={"KHR_materials_unlit":{}}))
    return len(g["materials"])-1


def attach(a,small,samples):
    rig = hair.Rig(a,small,"Bai-Ning")
    q = GUIDE.copy()
    if small:
        q = (q - [0,1548.6,9.89])*.527+[1.77,857.33,54.43]
        q[:,2] += [0,0,0,3,4,10,17,16,11]
        rig.capsule("chest",[-38,711,84],[45,711,84],42)
    else:
        rig.capsule("chest",[-82,1310,54],[91,1310,54],54)
    rig.ext["colliderGroups"].append(dict(name="Braid and collar",colliders=[0,1,4]))
    ids = rig.add_chain("Braid0",q,front=True)
    js = rig.ext["springs"][0]["joints"]
    for n,j in enumerate(js):
        j["hitRadius"] = rig.scale*(.015 if n<6 else .009)
        j["gravityPower"] = rig.scale*(.035 if n<4 else .17)
        j["stiffness"] = rig.scale*np.interp(n,[0,3,7],[3.5,2.2,.85])
    # Sweep the sampled front colour around the lock, closing the hidden side.
    rows,cols = 147,52
    t = np.repeat(np.linspace(0,8,rows),cols)
    phi = np.tile(np.arange(cols)*2*np.pi/cols,rows)
    spline = CubicSpline(np.arange(9),q)
    centre = spline(t)
    tangent = spline(t,1)
    tangent /= np.linalg.norm(tangent,axis=1)[:,None]
    cross = np.cross(tangent,[1,0,0])
    cross /= np.linalg.norm(cross,axis=1)[:,None]
    right = np.cross(cross,tangent)
    r = CubicSpline(np.arange(9),[16,21,23,22,21,17,13,8,.45])(t)*rig.scale
    r *= 1+.042*np.cos(9*phi+t*1.3)+.03*np.sin(18*phi-t*.6)
    # Three plaited sections at the nape transition into loose strands.
    plait = (1-smooth(2.1,3.8,t))*np.cos(3*phi-6.5*t)
    r *= 1+.105*plait
    normal = np.cos(phi)[:,None]*right+np.sin(phi)[:,None]*cross
    v = centre + r[:,None]*(np.cos(phi)[:,None]*right+.74*np.sin(phi)[:,None]*cross)
    source,colour=samples
    origin = CubicSpline(np.arange(9),GUIDE)(t)
    sample = np.c_[origin[:,0]+np.cos(phi)*r/rig.scale,origin[:,1].clip(1250,1460)]
    d,i = cKDTree(source[:,:2]).query(sample,k=6)
    tone = colour[i].mean(1)*.64 + .36*np.median(colour,axis=0)
    tone += (8*plait+6*np.sin(17*phi+.6*t)+3*np.cos(11*phi-.4*t)+4*np.sin(4*t+phi))[:,None]
    tone += (8*np.exp(-5*(np.cos(phi)-.25)**2))[:,None]
    h = np.arange(cols*(rows-1))
    k = h-h%cols+(h+1)%cols
    faces = [np.c_[h,h+cols,k], np.c_[k,h+cols,k+cols]]
    for off in [0,(rows-1)*cols]:
        cap = np.c_[np.zeros(cols-2,dtype=int),np.arange(1,cols-1),np.arange(2,cols)]+off
        faces.append(cap if off==0 else cap[:,::-1])
    u = np.clip(t-.52,0,6.999)
    j = u.astype(int)
    f = u-j
    root = 1-smooth(.1,1.35,t)
    at = dict(POSITION=a.append(v/1000,bounds=True),NORMAL=a.append(normal),
        COLOR_0=a.append((tone.clip(7,89)/255)**2.2),
        JOINTS_0=a.append(np.c_[np.full(len(t),rig.ids.index(rig.head)),ids[j],ids[j+1],np.zeros(len(t))],
                          "VEC4",component=5123),
        WEIGHTS_0=a.append(np.c_[root,(1-root)*(1-f),(1-root)*f,np.zeros(len(t))],"VEC4"))
    part = dict(attributes=at,material=unlit(a.g,"Bai Ning shoulder braid"),
                indices=a.append(np.vstack(faces)[:,::-1].reshape(-1,1),"SCALAR",component=5125))
    a.g["meshes"][0]["primitives"].append(part)
    rig.finish()


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("out",type=Path)
    args = cli.parse_args()
    if args.source.resolve()==args.out.resolve():
        cli.error("Choose a different output folder")
    for i,name in enumerate(FILES):
        path = args.source/name
        out = args.out/name
        if path.resolve()==out.resolve() or out.is_symlink():
            raise ValueError("Refusing to overwrite source")
        a = hair.vrm.Glb(path.read_bytes())
        if i==0:
            samples=restore_collar(a)
        attach(a,i!=0,samples)
        out.parent.mkdir(parents=True,exist_ok=True)
        a.save(out)
        print(out)
