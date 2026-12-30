"""Add forearm-driven spring sleeves to VA costumes with existing skirt rigs.

Run with a directory of unsleeved VRMs and a separate output directory.
"""
import argparse
from dataclasses import dataclass
from pathlib import Path
import runpy

import numpy as np
from scipy.sparse.csgraph import dijkstra, connected_components

skirt = runpy.run_path(str(Path(__file__).with_name("hunyuan-skirts.py")))
vrm = skirt["vrm"]
ramp = skirt["ramp"]


@dataclass(frozen=True)
class Sleeve:
    # Left drape tip in millimetres and sleeve primitive indices.
    tip: tuple
    parts: tuple = (0,)
    strength: float = 1.


SLEEVES = {
    "Bai-Ning": Sleeve((389, 550, -24)),
    "Feng-Bing": Sleeve((370, 435, -70)),
    "Lu-Furen": Sleeve((147, 625, -82), (1, 3, 4, 6)),
    "Mei-Ning": Sleeve((294, 746, -83)),
    "Nangong-Que": Sleeve((280, 773, -47)),
    "Nangong-Wan": Sleeve((227, 855, -28)),
    "Song-Yu": Sleeve((247, 851, 45), strength=.86),
    "Yin-Yue": Sleeve((306, 866, 17), strength=.76),
    "Ziling": Sleeve((291, 1050, 32), strength=.6),
    "Ziling-White": Sleeve((264, 375, -37), (42, 45)),
}


class Rig:
    def __init__(self, a, key):
        self.key = key
        self.style = SLEEVES[key]
        self.a = a
        self.nodes = a.g["nodes"]
        self.skin = a.g["skins"][0]
        self.ids = self.skin["joints"]
        self.bones = {k:self.ids.index(v["node"]) for k,v in
                      a.g["extensions"]["VRMC_vrm"]["humanoid"]["humanBones"].items()
                      if v["node"] in self.ids}
        self.ext = a.g["extensions"]["VRMC_springBone"]
        if any("Sleeve" in s.get("name","") for s in self.ext["springs"]):
            raise ValueError("Already has sleeves")
        mat = a.read(self.skin["inverseBindMatrices"]).reshape(-1,4,4)
        self.bind = list(mat)
        self.pos = np.linalg.inv(mat.transpose(0,2,1))[:,:3,3]*1000
        self.group = self.add_colliders()

    def add_colliders(self):
        indices = []
        for name,h,r in (("chest",1280,95), ("spine",1100,94), ("hips",950,105)):
            joint = self.bones[name]
            shape = dict(offset=(([0,h-62,0]-self.pos[joint])/1000).tolist(),
                         tail=(([0,h+62,0]-self.pos[joint])/1000).tolist(), radius=r/1000)
            indices.append(len(self.ext["colliders"]))
            self.ext["colliders"].append(dict(node=self.ids[joint],shape=dict(capsule=shape)))
        self.ext["colliderGroups"].append(dict(name="Sleeve clearance",colliders=indices))
        return len(self.ext["colliderGroups"]) - 1

    def chain(self, name, elbow, start, end):
        parent = self.ids[elbow]
        if not np.allclose(self.bind[elbow][:3,:3], np.eye(3), atol=1e-5):
            raise ValueError("Expected unrotated arm bind pose")
        prev = self.pos[elbow]
        springs,indices = [],[]
        for i,p in enumerate(np.linspace(start,end,6)):
            n = len(self.nodes)
            self.nodes[parent].setdefault("children",[]).append(n)
            self.nodes.append(dict(name=f"{name}_{i:02d}", translation=((p-prev)/1000).tolist()))
            parent,prev = n,p
            indices.append(len(self.ids))
            self.ids.append(n)
            bind = np.eye(4)
            bind[3,:3] = -p/1000
            self.bind.append(bind)
            springs.append(dict(node=n, stiffness=10 if i==0 else 23-2*i,
                                gravityPower=28 if i==0 else 4.5, gravityDir=[0,-1,0],
                                dragForce=.49 if i==0 else .54, hitRadius=.009))
        self.ext["springs"].append(dict(name=name,joints=springs,colliderGroups=[self.group]))
        return np.array(indices)

    def select(self, u, y, arm, graph, inv):
        m = (u>90)&(y<1140)&(arm>.25)
        if self.key=="Ziling-White":
            # Both separate silk panels were attached to the chest below 603 mm.
            m = (u>90)&(y<1140)
        if self.key=="Ziling":
            m = (u>155)&(y<1225)&(arm>.75)
        if self.key=="Bai-Ning":
            # The sash joins the sleeve behind the elbow. Follow the surface
            # from the waist, avoiding the disconnected robe beneath it.
            candidates = np.flatnonzero((u>74)&(y<1140))
            nodes,at = np.unique(inv[candidates],return_inverse=True)
            sub = graph[nodes][:,nodes]
            labels = connected_components(sub,directed=False)[1][at.ravel()]
            m[candidates] = np.isin(labels,np.unique(labels[m[candidates]]))
        return m

    def bind_arm(self, side, sign, v, j, w, graph, inv):
        upper, elbow, hand = [self.bones[side+k] for k in ("UpperArm","LowerArm","Hand")]
        e, h = self.pos[[elbow,hand]]
        line = h-e
        arm = (w*np.isin(j,[upper,elbow])).sum(1)
        m = self.select(v[:,0]*sign, v[:,1], arm, graph, inv)
        selected = np.flatnonzero(m)
        if len(selected)<200:
            raise ValueError(f"Missing {self.key} {side} sleeve")
        p = v[m]
        u, y, z = p[:,0]*sign, p[:,1], p[:,2]
        station = (p-e)@line / (line@line)
        radius = np.linalg.norm((p-e)-station[:,None]*line,axis=1)
        tip = np.array(self.style.tip)*[sign,1,1]
        puff = self.key=="Ziling"
        start = e+(-.12 if puff else .33)*line
        end = e+(.08 if puff else .72)*line
        chains = []
        for i,b in enumerate((0.,.5,1.)):
            anchor = start+(end-start)*b
            tail = tip+[sign*(b-.5)*42,0,(b-.5)*14]
            if puff:
                tail = anchor+[0,-110,0]
            chains.append(self.chain(side[0].upper()+"Sleeve"+str(i),elbow,anchor,tail))
        blend = np.clip((u-sign*start[0]+45)/(90+sign*(end-start)[0]),0,1)
        root = start[1]+blend*(end-start)[1]
        t = np.clip((root-y)/(root-tip[1]),0,1)
        f = ramp(.0,.56,t)
        if puff:
            f = ramp(-.12,.18,station)*ramp(.56,.34,station)*ramp(38,66,radius)
        elif self.key=="Lu-Furen":
            f = ramp(1065,805,y)*ramp(98,0,z)
        elif self.key=="Yin-Yue":
            f = ramp(.2,.94,station)*ramp(34,80,radius)
        else:
            f *= np.maximum(ramp(39,113,radius),ramp(h[1]-10,h[1]-105,y))
        f *= self.style.strength
        bones, coeff = self.interpolate(chains, blend, t, f)
        joint_ids, weights = self.combine(p, j[m], w[m], elbow, bones, coeff, f, graph, inv[selected])
        j[m], w[m] = self.smooth(graph, inv[selected], joint_ids, weights)
        return len(p)

    def interpolate(self, chains, blend, t, f):
        # Split each grid cell along one diagonal to use at most three springs.
        a = 1+(2*blend-1)*ramp(.42,.90,f) if self.key=="Bai-Ning" else 2*blend
        i = np.minimum(a.astype(int),1)
        a -= i
        depth = np.clip(t*5-1.3,0,3.7)
        if self.key=="Bai-Ning":
            depth *= ramp(.50,.95,f)
        k = depth.astype(int)
        b = depth-k
        chains = np.array(chains)
        left,right = chains[i,k],chains[i+1,k]
        bones = np.stack([left,right,left+1,right+1],axis=1)
        coeff = np.stack([np.maximum(0,1-a-b),np.minimum(1-b,a),np.minimum(1-a,b),np.maximum(0,a+b-1)],axis=1)
        return bones, coeff

    def combine(self, p, j, w, elbow, bones, coeff, f, graph, inv):
        u, y = abs(p[:,0]), p[:,1]
        puff = self.key=="Ziling"
        # Remove residual hip influences from the tips, keeping the upper arm attached.
        mix = ramp(1138,1045,y) if not puff else np.zeros_like(y)
        if self.key=="Bai-Ning":
            nodes,first,at = np.unique(inv,return_index=True,return_inverse=True)
            sub = graph[nodes][:,nodes].tocoo()
            sub.data = np.linalg.norm(p[first[sub.row]]-p[first[sub.col]],axis=1)
            d = dijkstra(sub.tocsr(),indices=np.flatnonzero(u[first]<85),min_only=True)[at.ravel()]
            anchor = np.clip(1-d/270,0,1)
            mix = np.maximum(mix,ramp(24,0,d))
            f *= 1-anchor
        else:
            anchor = np.zeros_like(y)
        base = np.column_stack([w*(1-mix[:,None]),mix*(1-anchor),mix*anchor])
        indices = np.column_stack([j,np.full(len(p),elbow),np.full(len(p),self.bones["hips"]),bones])
        weights = np.column_stack([base*(1-f[:,None]),coeff*f[:,None]])
        return indices, weights

    def smooth(self, graph, inv, indices, weights):
        # Filter across UV and material boundaries, then reduce to four weights.
        nodes,mapping = np.unique(inv,return_inverse=True)
        mapping = mapping.ravel()
        sparse = graph[nodes][:,nodes]
        sparse = sparse.multiply(1/np.asarray(sparse.sum(1))).tocsr()
        active,cols = np.unique(indices,return_inverse=True)
        matrix = np.zeros((len(nodes),len(active)))
        np.add.at(matrix,(mapping[:,None],cols.reshape(indices.shape)),weights)
        matrix /= matrix.sum(1,keepdims=True)
        for _ in range(18 if self.key in ("Bai-Ning","Lu-Furen") else 9):
            matrix = sparse@matrix
        keep = np.argpartition(-matrix,3,axis=1)[:,:4]
        rows = np.arange(len(nodes))[:,None]
        ww = matrix[rows,keep]
        for _ in range(4):
            matrix.fill(0)
            matrix[rows,keep] = ww/ww.sum(1,keepdims=True)
            ww = (sparse@matrix)[rows,keep]
        return active[keep][mapping], (ww/ww.sum(1,keepdims=True))[mapping]

    def apply(self):
        parts = [self.a.g["meshes"][0]["primitives"][i] for i in self.style.parts]
        attrs = [part["attributes"] for part in parts]
        v,j,w = (np.vstack([self.a.read(a[k]) for a in attrs]) for k in ("POSITION","JOINTS_0","WEIGHTS_0"))
        v *= 1000
        offsets = np.cumsum([0]+[self.a.g["accessors"][a["POSITION"]]["count"] for a in attrs])
        faces = np.vstack([self.a.read(p["indices"]).reshape(-1,3).astype(int)+off for p,off in zip(parts,offsets)])
        graph,inv = skirt["surface_graph"](v,faces)
        sizes = [self.bind_arm(side,sign,v,j,w,graph,inv) for side,sign in (("left",1),("right",-1))]
        if j.max()>=len(self.ids) or w.min()<0 or not np.allclose(w.sum(1),1,atol=1e-5):
            raise ValueError("Invalid sleeve weights")
        for at,start,stop in zip(attrs,offsets,offsets[1:]):
            self.a.replace(at["JOINTS_0"],j[start:stop])
            self.a.replace(at["WEIGHTS_0"],w[start:stop])
        self.skin["inverseBindMatrices"] = self.a.append(np.array(self.bind).reshape(-1,16),"MAT4")
        return sizes


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("out",type=Path)
    cli.add_argument("--models",nargs="+",choices=list(SLEEVES),default=list(SLEEVES))
    args = cli.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    for name in args.models:
        matches = list(args.source.rglob(name+".vrm"))
        if len(matches) != 1:
            raise ValueError(f"Expected one {name}.vrm under {args.source}, found {len(matches)}")
        path = matches[0]
        out = args.out/path.name
        if out.is_symlink() or out.resolve()==path.resolve():
            raise ValueError("Keep the source model intact")
        asset = vrm.Glb(path.read_bytes())
        sizes = Rig(asset,name).apply()
        asset.save(out)
        print(name,sizes,flush=True)
