"""Transfer existing Hunyuan hair shells to long-haired VA characters, then rig in VRM space.

Run with model-samples as input (see --help).
Requires numpy, scipy and opencv-python. Never modify the input models in place.
"""
import argparse
from copy import deepcopy
import importlib.util
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location("vrm", Path(__file__).with_name("hunyuan-vrm.py"))
vrm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vrm)

spec = importlib.util.spec_from_file_location("cloth", Path(__file__).with_name("hunyuan-cloth.py"))
cloth = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cloth)

# Hair tip height and half-width in millimetres. Back depth comes from the garment.
CUT = {
    "Song-Yu": (1120, 105),
    "Ziling": (880, 85),
    "Yin-Yue": (1165, 119),
    "Nangong-Wan": (1072, 94),
    "Lu-Furen": (1008, 81),
    "Mei-Ning": (1178, 100),
}


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def image_bytes(file, mat):
    g = file.g
    texture = mat["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    img = g["images"][g["textures"][texture]["source"]]
    view = g["bufferViews"][img["bufferView"]]
    start = view.get("byteOffset", 0)
    return file.binary[start:start+view["byteLength"]], img["mimeType"]


def transfer(a, src):
    """Reuse the closed shell from this same character. No second copy of the head."""
    p = deepcopy(src.g["meshes"][0]["primitives"][2])
    at = p["attributes"]
    if src.g["accessors"][at["POSITION"]]["count"] not in (12496, 11760):
        raise ValueError("Unexpected source hair topology")
    mat = deepcopy(src.g["materials"][p["material"]])
    data, mime = image_bytes(src, mat)
    g = a.g
    a.binary.extend(b'\0' * (-len(a.binary) % 4))
    g["bufferViews"].append(dict(buffer=0, byteOffset=len(a.binary), byteLength=len(data)))
    a.binary.extend(data)
    g["images"].append(dict(bufferView=len(g["bufferViews"])-1, mimeType=mime))
    g["textures"].append(dict(source=len(g["images"])-1))
    mat["pbrMetallicRoughness"]["baseColorTexture"]["index"] = len(g["textures"])-1
    p["material"] = len(g["materials"])
    g["materials"].append(mat)
    for name, accessor in list(at.items()):
        if name not in ("POSITION", "JOINTS_0", "WEIGHTS_0"):
            at[name] = a.append(src.read(accessor), src.g["accessors"][accessor]["type"])
    p["indices"] = a.append(src.read(p["indices"]), "SCALAR", component=5125)
    g["meshes"][0]["primitives"].append(p)
    return p, src.read(at["POSITION"])*1000


def back_depth(key, y):
    if key == 'Ziling':
        return np.interp(y, [880,970,1050,1140,1210,1320,1410,1480,1560],
                         [84,70,55,36,37,44,42,45,34])
    return cloth.centre_depth(key,y)


class Rig:
    def __init__(self, asset, small, key):
        self.a = asset
        g = asset.g
        self.nodes = g["nodes"]
        self.skin = g["skins"][0]
        self.ids = self.skin["joints"]
        self.ibm = list(asset.read(self.skin["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1).astype(float))
        self.bones = g["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"]
        self.head = self.bones["head"]["node"]
        if "VRMC_springBone" in g["extensions"]:
            raise ValueError("Existing physics must be merged explicitly")
        self.ext = dict(specVersion="1.0", springs=[], colliders=[], colliderGroups=[])
        g.setdefault("extras", {})["vaHairPhysics"] = 1
        g["extensionsUsed"].append("VRMC_springBone")
        g["extensions"]["VRMC_springBone"] = self.ext
        self.scale = .54 if small else 1.
        self.key = key
        self.small = small
        self.collisions()

    def local(self, node, point):
        return (self.ibm[self.ids.index(node)] @ np.r_[np.array(point)/1000, 1])[:3].tolist()

    def capsule(self, name, start, end, radius):
        n = self.bones[name]["node"]
        shape = dict(offset=self.local(n,start), tail=self.local(n,end), radius=radius/1000)
        self.ext["colliders"].append(dict(node=n,shape=dict(capsule=shape)))

    def collisions(self):
        if self.small:
            self.capsule("neck",[2,778,59],[2,835,55],24)
            self.capsule("chest",[-67,760,56],[70,760,56],41)
            self.capsule("chest",[2,750,62],[2,656,62],55)
            self.capsule("spine",[2,656,64],[2,518,64],54)
        else:
            self.capsule("neck",[0,1455,4],[0,1535,4],43)
            self.capsule("chest",[-124,1380,6],[124,1380,6],58)
            for start,end,bone in [(1400,1230,'chest'),(1230,1000,'spine')]:
                def ctr(y):
                    depth = back_depth(self.key,y) if self.key in CUT else 85
                    return [0,y,74-depth]
                self.capsule(bone,ctr(start),ctr(end),72)
        if not self.small and self.key in CUT:
            # Guard the edges of the hair when turning over either shoulder.
            for h in (1410, 1340, 1270, 1200, 1130):
                depth = back_depth(self.key,h)
                self.capsule("chest" if h>=1270 else "spine",
                             [-108,h,76-depth],[108,h,76-depth],78)
        self.ext["colliderGroups"].append(dict(name="Shoulders and back",
            colliders=list(range(len(self.ext["colliders"])))))
        if self.key=="Ziling-White":
            self.capsule("chest",[-56,1300,63],[56,1300,63],71)
            self.ext["colliderGroups"].append(dict(name="Collar",colliders=[0,1,4]))

    def add_chain(self, name, pts, front=False):
        ids = []
        js = []
        parent = self.head
        for i,pt in enumerate(pts):
            n = len(self.nodes)
            self.nodes[parent].setdefault("children",[]).append(n)
            self.nodes.append(dict(name=name+"_%02d"%i,translation=self.local(parent,pt)))
            parent = n
            ids.append(len(self.ids))
            self.ids.append(n)
            ib = np.eye(4)
            ib[:3,3] = -pt/1000
            self.ibm.append(ib)
            t = i/(len(pts)-1)
            js.append(dict(node=n,hitRadius=(.017 if not front else .006)*self.scale,dragForce=.49-.12*t,
                stiffness=self.scale*(2.5-1.57*t)*(1.3 if front else 1.),
                gravityPower=.061*self.scale,gravityDir=[0,-1,0]))
        self.ext["springs"].append(dict(name=name,joints=js,colliderGroups=[1 if front else 0],
            center=self.bones["hips"]["node"]))
        return np.array(ids)

    def bind(self, prim, v, name, front=False):
        # Interpolate neighbouring rails on the original closed shell. An entire
        # horizontal section shares a common rest height, including UV seams.
        x,y,z = v.T
        high, low = y.max(),y.min()
        param = np.clip((high-y)/(high-low),0,1)
        if name == "Fall" and self.key not in ("Ziling-White", "Yin-Yue"):
            # Preserve the relief of the original shell while breaking up its
            # perfectly straight lower edge. Only shift existing tip vertices.
            phase = x / self.scale
            spread = 8*np.sin(.31*phase)+5*np.sin(.62*phase+.7)+4*np.sin(.16*phase)
            fade = smooth(.71,.97,param)*smooth(1.,.98,param)
            y += self.scale*fade*(spread*.54+2)
            low = y.min()
            param = np.clip((high-y)/(high-low),0,1)
        nr = 1 if front else 3
        steps = 7
        rails = []
        mids = []
        widths = []
        for t in np.linspace(0,1,steps+1):
            row = v[abs(param-t)<.052]
            c = np.median(row,axis=0)
            c[1] = high-(high-low)*t
            mids.append(c)
            widths.append(max(3,np.ptp(row[:,0])*.5))
        for i in range(nr):
            points = np.array(mids)
            # Parallel guides avoid a scissor motion at the tapered tips.
            points[:,0] += (i-(nr-1)*.5)*np.median(widths)*.85
            rails.append(self.add_chain(name+str(i),points,front))
        rails = np.array(rails)
        t = np.clip((param-.14)/.86*(steps-1),0,steps-1.0001)
        j = t.astype(int)
        w = t-j
        knots = np.linspace(0,1,len(mids))
        across = np.clip((x-np.interp(param,knots,np.array(mids)[:,0]))/
                         np.median(widths)/.85+1,0,1.9999) if nr>1 else np.zeros_like(x)
        i = across.astype(int)
        f = across-i
        k = rails[i,j]
        l = rails[np.minimum(nr-1,i+1),j]
        joint = np.stack([k,k+1,l,l+1],1)
        weight = np.stack([(1-w)*(1-f),w*(1-f),(1-w)*f,w*f],1)
        top = param < .14
        root = self.ids.index(self.head)
        blend = smooth(.02,.14,param[top])
        joint[top] = np.stack([np.full(top.sum(),root),rails[i[top],0],
                               rails[np.minimum(nr-1,i[top]+1),0],np.zeros(top.sum(),int)],1)
        weight[top] = np.stack([1-blend,blend*(1-f[top]),blend*f[top],np.zeros(top.sum())],1)
        at = prim['attributes']
        at["POSITION"] = self.a.append(v/1000,bounds=True)
        at["JOINTS_0"] = self.a.append(joint,"VEC4",component=5123)
        at["WEIGHTS_0"] = self.a.append(weight,"VEC4")
        assert np.allclose(weight.sum(1),1) and np.min(weight)>=0
        if name == 'Fall' and self.key in ("Song-Yu", "Ziling", "Nangong-Wan", "Yin-Yue", "Mei-Ning"):
            self.tuck_nape(v, rails)

    def tuck_nape(self, fall, rails):
        """Blend the short posterior edge into the moving roots. Retain face deltas."""
        g = self.a.g
        index = next(i for i,n in enumerate(self.nodes) if n.get("mesh")==1)
        n = self.nodes[index]
        at = g["meshes"][1]["primitives"][0]["attributes"]
        head = self.ids.index(self.head)
        origin = np.linalg.inv(self.ibm[head])[:3,3]*1000
        v = self.a.read(at["POSITION"])*1000
        if not self.small:
            assert n.get("skin") is None and index in self.nodes[self.head]["children"]
            self.nodes[self.head]["children"].remove(index)
            g["scenes"][0]["nodes"].append(index)
            n["skin"] = 0
            v += origin
        x,y,z = ((v-origin)/self.scale).T
        amount = smooth(26,-85,y)*smooth(-9,-43,z)*smooth(103,75,abs(x))
        if self.key == "Yin-Yue":
            amount *= .68
        # Ease the cut edge to the *inside* of the upper hair cross-section.
        centers = []
        for h in np.linspace(fall[:,1].min(),fall[:,1].max(),36):
            row = fall[abs(fall[:,1]-h)<12*self.scale]
            centers.append([h,np.median(row[:,2])])
        hy,hz = np.array(centers).T
        v[:,0] += (origin[0]-v[:,0])*amount*.44
        v[:,2] += (np.interp(v[:,1],hy,hz)-v[:,2])*amount*.89
        joint = np.zeros((len(v),4),int)
        joint[:,0] = head
        joint[:,1:3] = rails[1,:2]
        f = np.clip((hy[-1]-v[:,1])/(hy[-1]-hy[0])*7-.70,0,1)
        w = np.stack([1-amount,amount*(1-f),amount*f,np.zeros(len(v))],1)
        self.a.replace(at["POSITION"],v/1000)
        at["JOINTS_0"] = self.a.append(joint,"VEC4",component=5123)
        at["WEIGHTS_0"] = self.a.append(w,"VEC4")

    def finish(self):
        self.skin["inverseBindMatrices"] = self.a.append(np.array(self.ibm).transpose(0,2,1).reshape(-1,16),"MAT4")


def convert(path, key, src, out):
    a = vrm.Glb(path.read_bytes())
    g = a.g
    small = path.parent.name in ("Swimwear","Pearl-Lace-Fit")
    rig = Rig(a,small,key)
    parts = g["meshes"][0]["primitives"]
    if key == "Ziling-White":
        cloth.restore(a,key,image_bytes)
        for i in [39,30,31,32,33,34,35]:
            p = parts[i]
            v = a.read(p["attributes"]["POSITION"])*1000
            if len(v) != (5670 if i==39 else 2175):
                raise ValueError("Unexpected white-costume hair topology")
            rig.bind(p,v,"Fall" if i==39 else "Side%d_"%i,i!=39)
    elif small:
        p = parts[2]
        v = a.read(p["attributes"]["POSITION"])*1000
        if len(v) not in (12496,11760):
            raise ValueError("Unexpected variant hair topology")
        rig.bind(p,v,"Fall")
    else:
        cloth.restore(a,key,image_bytes)
        p,v = transfer(a,vrm.Glb(src.read_bytes()))
        bottom,width = CUT[key]
        cols = 84 if key=="Lu-Furen" else 88
        rows = v.reshape(-1,cols,3)
        x,y,z = v.T
        t = (y-y.min())/np.ptp(y)
        y[:] = bottom + t*(1615-bottom)
        mid = np.mean(rows[:,:,0],axis=1)
        x[:] = (x-np.repeat(mid,cols))*(width/(np.ptp(x)*.5))
        x[:] *= 1-.22*smooth(1440,1590,y)
        local = z-np.repeat(rows[:,:,2].max(1),cols)
        depth = back_depth(key,y)
        z[:] = -depth-9+local*1.08
        # Embed the roots within the coif, without folding the tips into the robe.
        z[:] += (depth+9-49)*smooth(1510,1615,y)
        # Bring the nape into the coif before it curves around the shoulders.
        z[:] -= 12*smooth(1425,1510,y)*smooth(1612,1534,y)
        rig.bind(p,v,"Fall")
    rig.finish()
    if path.resolve()==out.resolve() or out.is_symlink():
        raise ValueError("Refusing to overwrite a source model or symbolic link")
    out.parent.mkdir(exist_ok=True,parents=True)
    for prim in parts:
        at = prim["attributes"]
        if "JOINTS_0" not in at:
            continue
        j = a.read(at["JOINTS_0"])
        w = a.read(at["WEIGHTS_0"])
        if j.max() >= len(rig.ids) or not np.allclose(w.sum(1),1,atol=1e-4):
            raise ValueError(f"Invalid weights in {path}")
    a.save(out)
    return len(rig.ext["springs"])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path,help="model-samples directory")
    cli.add_argument("out",type=Path,help="separate staging directory")
    args = cli.parse_args()
    if args.source.resolve()==args.out.resolve():
        cli.error("Choose a separate staging directory")
    for name in [*CUT,"Ziling-White"]:
        base = args.source
        src = base/"Swimwear"/(name+"-Swim.vrm")
        paths = [base/("Yin-Yue-Frost.vrm" if name=="Yin-Yue" else name+".vrm")]
        if name in CUT:
            paths += [src, *sorted((base/"Pearl-Lace-Fit").glob(name+"-Pearl*.vrm"))]
            if len(paths)!=3:
                raise ValueError("Expected one variant per costume for "+name)
        for path in paths:
            out = args.out/path.relative_to(base)
            print(path.stem,convert(path,name,src,out),flush=True)
