"""Add Mu Peiling's twelve-panel spring rig to existing VA costumes in a staging directory."""
import argparse
from dataclasses import dataclass
import importlib.util
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

spec = importlib.util.spec_from_file_location("vrm", Path(__file__).with_name("hunyuan-vrm.py"))
vrm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vrm)


@dataclass(frozen=True)
class Dress:
    # In millimetres, start at the belt and end at the lowest cloth edge.
    belt: int
    hem: int
    widths: tuple
    back: tuple
    front: tuple
    parts: tuple = (0,)
    strength: float = 1.


DRESSES = {
    "Bai-Ning": Dress(971, 39, (165, 194, 220, 255, 298, 336),
                      (125, 155, 182, 207, 232, 260), (125, 143, 162, 170, 174, 168)),
    "Feng-Bing": Dress(971, 64, (164, 183, 211, 229, 252, 269),
                       (125, 147, 165, 175, 184, 188), (103, 115, 122, 133, 142, 144)),
    "Lu-Furen": Dress(1000, 23, (156, 185, 218, 242, 273, 310),
                      (90, 110, 117, 133, 170, 201), (107, 108, 111, 114, 120, 125), (0,31), .88),
    "Mei-Ning": Dress(1030, 316, (165, 172, 181, 190, 207, 221),
                      (85, 110, 122, 132, 132, 136), (109, 114, 118, 123, 120, 113), strength=.85),
    "Nangong-Que": Dress(965, 48, (160, 197, 228, 254, 277, 306),
                         (98, 125, 157, 190, 218, 245), (123, 133, 145, 156, 163, 168)),
    "Nangong-Wan": Dress(990, 30, (166, 214, 268, 332, 375, 404),
                         (103, 120, 147, 182, 221, 282), (122, 126, 135, 142, 148, 149), (0,6)),
    "Song-Yu": Dress(987, 172, (166, 198, 221, 257, 287, 317),
                     (71, 100, 138, 175, 210, 225), (144, 152, 145, 129, 112, 97), strength=.84),
    "Yin-Yue-Frost": Dress(1070, 767, (150, 160, 173, 188, 201, 210),
                           (97, 104, 116, 122, 122, 119), (115, 120, 124, 124, 128, 135), strength=.66),
    "Ziling": Dress(997, 145, (159, 188, 213, 247, 288, 317),
                    (77, 87, 115, 148, 179, 204), (145, 157, 169, 175, 198, 205), strength=.87),
    "Ziling-White": Dress(1035, 65, (150, 180, 213, 245, 275, 302),
                          (89, 108, 128, 153, 176, 198), (117, 122, 131, 141, 144, 143), (1,2,15,16)),
}


def ramp(start, end, value):
    f = np.clip((value - start) / (end - start), 0, 1)
    return f*f*(3-2*f)


def surface_graph(points, faces):
    # Weld UV seams for weight filtering only. Do not weld the actual mesh.
    _, inv = np.unique(points.round(2), axis=0, return_inverse=True)
    inv = inv.ravel()
    edges = inv[faces[:, [0, 1, 2, 0]]]
    edges = np.stack((edges[:, :-1], edges[:, 1:]), -1).reshape(-1, 2)
    size = inv.max()+1
    graph = coo_matrix((np.ones(len(edges)), edges.T), shape=(size, size)).tocsr()
    graph = graph + graph.T
    graph.data.fill(1.)
    graph.setdiag(3)
    return graph, inv


def footwear(points, graph, inv, threshold):
    # Song Yu and Ziling have disconnected boots, still in the dress primitive.
    bottom = np.flatnonzero(points[:, 1] < threshold)
    nodes, remap = np.unique(inv[bottom], return_inverse=True)
    _, components = connected_components(graph[nodes][:, nodes], directed=False)
    labels = components[remap.ravel()]
    mask = np.zeros(len(points), bool)
    mask[bottom] = np.isin(labels, labels[points[bottom, 1] < 55])
    return mask


def cloth_fraction(key, dress, v, arm, graph, inv):
    x, y, z = v.T
    u = abs(x)
    t = (dress.belt-y)/(dress.belt-dress.hem)
    side = ramp(93, 207, u)
    rear = ramp(-20, -121, z)*ramp(58, 120, np.hypot(x, z))
    front = ramp(86, 157, z)*ramp(32, 120, u)
    weight = (.67*side + (1-side)*(.84*rear + .2*front))
    weight *= 1-.35*ramp(.64, 1, t)*ramp(215, 92, u)
    if key in ("Song-Yu", "Ziling"):
        shoe = footwear(v, graph, inv, 735 if key=="Song-Yu" else 640)
        weight[shoe] = 0
        weight *= 1-ramp(570, 820, y)*ramp(162, 94, u)*ramp(-42, 12, z)
    elif key == "Mei-Ning":
        weight *= np.maximum(ramp(138, 179, u), ramp(-69, -112, z))
        weight *= ramp(315, 370, y)
    elif key == "Yin-Yue-Frost":
        # Exclude the suspended central ribbon, fox tail and both legs.
        weight *= ramp(790, 843, y)*ramp(100, 144, u)
    elif key != "Ziling-White":
        weight *= np.maximum(ramp(116, 176, u), ramp(-67, -115, z))
    return weight*dress.strength*ramp(.02, .49, t)*ramp(.28, .035, arm)


class Panels:
    count = 12

    def __init__(self, a, dress):
        self.a = a
        self.dress = dress
        g = a.g
        self.nodes = g["nodes"]
        self.skin = g["skins"][0]
        self.ids = self.skin["joints"]
        self.bind = list(a.read(self.skin["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1))
        self.bones = {key: value["node"] for key, value in
                      g["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"].items()}
        self.ext = g["extensions"].setdefault("VRMC_springBone", {
            "specVersion": "1.0", "springs": [], "colliders": [], "colliderGroups": []})
        if "VRMC_springBone" not in g["extensionsUsed"]:
            g["extensionsUsed"].append("VRMC_springBone")
        if any(s["name"].startswith("Hem") for s in self.ext["springs"]):
            raise ValueError("An existing hem must not be bound twice")
        g.setdefault("extras", {})["vaGarmentPhysics"] = 1
        self.height = np.linspace(dress.belt, dress.hem, 6)
        self.radius = (np.array(dress.front)+dress.back)/2
        self.offset = self.radius-dress.back
        group = self.leg_colliders()
        self.guides = np.array([self.chain(i, group) for i in range(self.count)])

    def leg_colliders(self):
        cols = []
        for side in ("left", "right"):
            for start, end, r in (("UpperLeg","LowerLeg",.055),("LowerLeg","Foot",.038)):
                n = self.bones[side+start]
                tail = np.asarray(self.nodes[self.bones[side+end]]["translation"]).copy()
                tail[2] = 0
                shape = dict(offset=[0.,0.,0.], tail=tail.tolist(), radius=r)
                cols.append(len(self.ext["colliders"]))
                self.ext["colliders"].append(dict(node=n,shape=dict(capsule=shape)))
        group = len(self.ext["colliderGroups"])
        self.ext["colliderGroups"].append(dict(name="Hem clearance", colliders=cols))
        return group

    def chain(self, i, group):
        angle = 2*np.pi*i/self.count
        pts = np.column_stack([np.sin(angle)*np.array(self.dress.widths), self.height,
                               np.cos(angle)*self.radius+self.offset])/1000
        parent = self.bones["hips"]
        spring = dict(name=f"Hem{i:02d}", joints=[], colliderGroups=[group])
        self.ext["springs"].append(spring)
        ids = []
        length = (self.dress.belt-self.dress.hem)/930
        for level, pt in enumerate(pts):
            n = len(self.nodes)
            local = (self.bind[self.ids.index(parent)] @ np.r_[pt,1])[:3]
            self.nodes[parent].setdefault("children", []).append(n)
            self.nodes.append(dict(name=f"Hem{i:02d}_{level:02d}", translation=local.tolist()))
            parent = n
            ids.append(len(self.ids))
            self.ids.append(n)
            ib = np.eye(4)
            ib[:3,3] = -pt
            self.bind.append(ib)
            rigidity = 28 + (12+2*np.cos(angle)-28)*level/5
            spring["joints"].append(dict(node=n,hitRadius=.012,stiffness=float(rigidity*length),
                gravityPower=2.*length,gravityDir=[0,-1,0],dragForce=.45))
        return ids

    def weights(self, v):
        x, y, z = v.T
        t = np.clip((self.dress.belt-y)/(self.dress.belt-self.dress.hem)*5-.48,0,4.9999)
        row = t.astype(int)
        t -= row
        def sample(data):
            return np.interp(y,self.height[::-1],data[::-1])
        angle = np.arctan2(x/sample(self.dress.widths),
                           (z-sample(self.offset))/sample(self.radius))
        u = np.mod(angle*self.count/(2*np.pi),self.count)
        sector = np.floor(u).astype(int)
        u -= sector
        p = self.guides[sector % self.count,row]
        q = self.guides[(sector+1) % self.count,row]
        # Triangular rather than bilinear interpolation leaves a slot for a leg.
        return (np.stack([p,q,p+1,q+1],1),
                np.stack([np.maximum(0,1-u-t),np.minimum(1-t,u),
                          np.minimum(1-u,t),np.maximum(0,t+u-1)],1))

    def apply(self, key, part):
        prim = self.a.g["meshes"][0]["primitives"][part]
        at = prim["attributes"]
        v = self.a.read(at["POSITION"])*1000
        j = self.a.read(at["JOINTS_0"])
        w = self.a.read(at["WEIGHTS_0"])
        arm_ids = [self.ids.index(self.bones[s+b]) for s in ("left","right")
                   for b in ("Shoulder","UpperArm","LowerArm","Hand")]
        arm = np.sum(w*np.isin(j,arm_ids),axis=1)
        faces = self.a.read(prim["indices"]).reshape(-1,3)
        graph, inv = surface_graph(v,faces)
        f = cloth_fraction(key, self.dress, v, arm, graph, inv)
        selected = np.flatnonzero(f>1e-4)
        if not len(selected):
            return 0
        nodes, mapping = np.unique(inv[selected], return_inverse=True)
        mapping = mapping.ravel()
        sparse = graph[nodes][:,nodes]
        sparse = sparse.multiply(1/np.array(sparse.sum(1))).tocsr()
        bones, coeff = self.weights(v[selected])
        indices = np.hstack([j[selected],bones])
        blend = f[selected,None]
        weights = np.hstack([w[selected]*(1-blend),coeff*blend])
        # Average across UV seams before cutting to four joint influences.
        active, remap = np.unique(indices, return_inverse=True)
        matrix = np.zeros((len(nodes),len(active)))
        np.add.at(matrix,(mapping[:,None],remap.reshape(indices.shape)),weights)
        matrix /= matrix.sum(1,keepdims=True)
        for _ in range(6):
            matrix = sparse @ matrix
        keep = np.argpartition(-matrix,3,axis=1)[:,:4]
        rows = np.arange(len(nodes))[:,None]
        ww = matrix[rows,keep]
        for _ in range(3):
            matrix.fill(0)
            matrix[rows,keep] = ww/ww.sum(1,keepdims=True)
            ww = (sparse @ matrix)[rows,keep]
        j[selected] = active[keep][mapping]
        w[selected] = (ww/ww.sum(1,keepdims=True))[mapping]
        if not np.isfinite(w).all() or not np.allclose(w.sum(1),1,atol=1e-5):
            raise ValueError(f"Invalid weights in {key}, part {part}")
        self.a.replace(at["JOINTS_0"],j)
        self.a.replace(at["WEIGHTS_0"],w)
        return len(selected)

    def finish(self):
        self.skin["inverseBindMatrices"] = self.a.append(
            np.array(self.bind).transpose(0,2,1).reshape(-1,16),"MAT4")


def match_back_seam(asset):
    """Keep the robe and the restored panel together when the hem swings."""
    parts = asset.g["meshes"][0]["primitives"]
    for patch in parts[1:]:
        if asset.g["materials"][patch["material"]].get("name") != "Restored back":
            continue
        body = parts[0]
        source = body["attributes"]
        target = patch["attributes"]
        used = np.unique(asset.read(body["indices"]))
        pos = asset.read(source["POSITION"])[used]
        panel = asset.read(target["POSITION"])
        # Only shared positions used by both materials constitute the rim.
        # Unused body vertices still contain the old interior of the panel.
        _, ids = np.unique(np.vstack((pos,panel)),axis=0,return_inverse=True)
        left,right = np.split(ids.ravel(),[len(pos)])
        rim = np.flatnonzero(np.isin(right,left))
        order = left.argsort()
        original = used[order[np.searchsorted(left[order],right[rim])]]
        for attr in ("JOINTS_0","WEIGHTS_0"):
            values = asset.read(target[attr]).copy()
            values[rim] = asset.read(source[attr])[original]
            asset.replace(target[attr],values)


def convert(path, out):
    if out.is_symlink() or out.resolve()==path.resolve():
        raise ValueError("Keep the source model intact")
    asset = vrm.Glb(path.read_bytes())
    dress = DRESSES[path.stem]
    rig = Panels(asset,dress)
    sizes = [rig.apply(path.stem,i) for i in dress.parts]
    if sum(sizes)<1000:
        raise ValueError(f"Missing skirt geometry in {path}")
    match_back_seam(asset)
    rig.finish()
    out.parent.mkdir(exist_ok=True,parents=True)
    asset.save(out)
    print(path.name,sizes,flush=True)


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("out",type=Path)
    cli.add_argument("--models",nargs="+",choices=list(DRESSES),default=list(DRESSES))
    args = cli.parse_args()
    for name in args.models:
        path = args.source/(name+".vrm")
        convert(path,args.out/path.name)
