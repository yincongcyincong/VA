"""Bake original VRM garment panels in garment space. Coordinates are millimetres."""
import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

# Rear projection, facing down the positive z axis. Each texel is half a millimetre.
LEFT, TOP, RATE = -230, 1570, 2
HEIGHT, WIDTH = 2100, 920


def project(a, prim, image_bytes, front=False):
    """Rasterize the visible surface with its original UVs, including island boundaries."""
    at = prim['attributes']
    v = a.read(at['POSITION'])*1000
    if front:
        v[:,2] *= -1
    uv = a.read(at['TEXCOORD_0'])
    col = a.read(at['COLOR_0'])[:, :3] if 'COLOR_0' in at else np.ones_like(v)
    mat = a.g['materials'][prim['material']]
    data, _ = image_bytes(a, mat)
    tex = cv2.imdecode(np.frombuffer(data, np.uint8), 1)
    faces = a.read(prim['indices']).reshape(-1,3)
    screen = (v[:,:2]-[LEFT,TOP])*[RATE,-RATE]
    lo = np.ceil(screen[faces].min(1)).astype(int).clip(0)
    hi = np.floor(screen[faces].max(1)).astype(int).clip(None,[WIDTH-1,HEIGHT-1])
    size = hi-lo+1
    use = (size>0).all(1) & (v[faces,2].min(1)<0)
    depth = np.full(HEIGHT*WIDTH, np.inf)
    grid = np.zeros((HEIGHT*WIDTH,5),np.float32)
    attr = np.column_stack([uv*tex.shape[1::-1]-.5,col])
    # Interpolate in screen space per fragment. Never blend across UV seams.
    for batch in np.array_split(np.flatnonzero(use), 32):
        count = size[batch].prod(1)
        tri = np.repeat(batch,count)
        offset = np.arange(len(tri))-np.repeat(np.cumsum(count)-count,count)
        i = lo[tri,0]+offset%size[tri,0]
        j = lo[tri,1]+offset//size[tri,0]
        p,q,r = screen[faces[tri]].transpose(1,2,0)
        x,y = i-p[0],j-p[1]
        (u,t),(w,h) = q-p,r-p
        det = u*h-w*t
        with np.errstate(divide='ignore',invalid='ignore'):
            b,c = (x*h-w*y)/det, (u*y-t*x)/det
            weights = np.stack([1-b-c,b,c],1)
        keep = (weights>=-1e-6).all(1)
        index = j[keep]*WIDTH+i[keep]
        weights = weights[keep]
        ids = faces[tri[keep]]
        z = (v[ids,2]*weights).sum(1)
        np.minimum.at(depth,index,z)
        near = z==depth[index]
        grid[index[near]] = np.einsum('ij,ijk->ik',weights[near],attr[ids[near]])
    grid = grid.reshape(HEIGHT,WIDTH,5)
    rgb = cv2.remap(tex,grid[:,:,:2].copy(),None,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    rgb = rgb.astype(np.float32)*np.clip(grid[:,:,2:],0,1)**(1/2.2)
    depth = depth.reshape(HEIGHT,WIDTH)
    holes = ~np.isfinite(depth)
    if holes.any():
        nearest = distance_transform_edt(holes,return_distances=False,return_indices=True)
        rgb[holes] = rgb[tuple(nearest[:,holes])]
    return rgb,depth


# Half-widths of the missing cloth at measured heights, excluding intact trim.
PANELS = {
    "Song-Yu": [(1099, 22), (1145, 94), (1200, 115), (1280, 116), (1430, 105), (1490, 83)],
    "Mei-Ning": [(1108, 58), (1180, 63), (1225, 64), (1250, 82), (1320, 101), (1430, 103), (1508, 59)],
    "Nangong-Wan": [(940, 6), (980, 50), (1040, 88), (1100, 99), (1220, 103), (1300, 99), (1370, 84), (1475, 77)],
    "Yin-Yue": [(1093, 9), (1140, 42), (1170, 50), (1190, 89), (1240, 99), (1320, 129), (1438, 106)],
    "Lu-Furen": [(981, 20), (1010, 67), (1060, 86), (1380, 86), (1480, 61)],
    "Ziling": [(873, 9), (940, 55), (1010, 95), (1135, 102), (1280, 106), (1330, 99), (1450, 82), (1490, 61)],
    "Ziling-White": [(1095, 87), (1270, 85), (1360, 82), (1460, 75), (1558, 55)],
}


def ramp(start, end, v):
    t = np.clip((v-start)/(end-start), 0, 1)
    return t*t*(3-2*t)


def mix(a,b,t):
    return a+(b-a)*t[...,None]


def sample(atlas,x,y):
    u,v = np.broadcast_arrays((x-LEFT)*RATE,(TOP-y)*RATE)
    return cv2.remap(atlas,u.astype('f'),v.astype('f'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)


def fold(t,length):
    return abs((t+length)%(2*length)-length)


def weave(key,back,front,x,y):
    """Continue real fabric across the occlusion. Keep front closures off the back."""
    u = abs(x)
    if key == "Lu-Furen":
        # The brocade repeats along the entire length of the mantle.
        return sample(back,x,998-fold(y-998,426))
    if key == "Mei-Ning":
        # Extend the gold scroll from either side of the hair tip.
        belt = sample(back,57+fold(57-u,31),y)
        silk = sample(back,.55*x,1017-.93*(y-1225))
        shoulder = sample(front,92+fold(u*.31,16),1310+fold(y-1310,101))
        silk = mix(silk,shoulder,ramp(1275,1370,y))
        return mix(belt,silk,ramp(1222,1227,y))
    if key == "Song-Yu":
        silk = sample(back,x*.71,1002-(y-1170))
        # Follow the sloping wrapped sash visible on the two sides.
        source = 57+fold(u-57,22)
        sash = sample(back,source,1096+fold(y-1134+u*.29,25))
        return mix(sash,silk,ramp(1127+.28*u,1151+.28*u,y))
    if key == "Nangong-Wan":
        # Follow the same two embroidered rails up from the skirt.
        width = np.interp(y,[1030,1150,1220,1450],[74,59,58,76])
        source_y = 930-fold(y-930,330)
        rail = np.interp(source_y,[610,800,1015],[120,101,77])
        silk = sample(back,x*rail/width,source_y)
        belt = sample(front,41+fold(u-41,48),y)
        belt = mix(belt,sample(back,89+fold(u-89,5),y),ramp(60,82,u))
        side = sample(back,93+fold(u-93,14),source_y)
        silk = mix(silk,side,ramp(81,102,u))
        return mix(silk,belt,ramp(1149,1155,y)*ramp(1219,1214,y))
    if key == "Yin-Yue":
        # Keep the back ribbon, fur, and tail as distinct surfaces.
        belt = sample(back,64+fold(u-64,21),y)
        fur = sample(front,x*.72,np.minimum(y,1460))
        return mix(belt,fur,ramp(1169,1176,y))
    if key == "Ziling":
        skirt = sample(back,x,879-fold(y-879,340))
        # Side lacing, leather and layered feather yoke are separate panels.
        strap = sample(front,-(59+fold(u-59,44)),y+10)
        # Join the silk bands to the original side height without the gold clasp.
        border = sample(front,-(88+fold(u-88,15)),y+9)
        strap = mix(strap,border,ramp(52,77,u))
        bodice = sample(front,x,1241+fold(y-1230,62))
        feathers = sample(back,87+fold(u-87,54),1350+fold(y-1350,82))
        cloth = mix(skirt,strap,ramp(1104,1111,y))
        cloth = mix(cloth,bodice,ramp(1225,1233,y))
        return mix(cloth,feathers,ramp(1323+.15*u,1341+.15*u,y))
    if key == "Ziling-White":
        # White satin, piping and the matching gold sash on the opposite face.
        silk = sample(front,-(36+.60*u),1257+fold(y-1257,152))
        collar = sample(front,-(72+.51*u),1390+fold(y-1390,50))
        silk = mix(silk,collar,ramp(1380,1408,y))
        trim = sample(front,x*.86,np.clip(y,1160,1257))
        return mix(silk,trim,ramp(1190,1198,y)*ramp(1256,1248,y))
    raise KeyError(key)


def panel(key, back, front):
    heights,widths = zip(*PANELS[key])
    top = heights[-1]
    area = np.s_[0:int((TOP-heights[0]+42)*RATE), int((-LEFT-165)*RATE):int((-LEFT+165)*RATE)]
    j,i = np.mgrid[area]
    x,y = LEFT+i/RATE,TOP-j/RATE
    width = np.interp(y,heights,widths)
    amount = ramp(width+6,width-3,abs(x))*ramp(heights[0]-7,heights[0]+3,y)*ramp(top+10,top-2,y)
    cloth = weave(key,back,front,x,y)
    return mix(back[area],cloth,amount).clip(0,255).astype('uint8')


# Heights, rear depth on the centre line and falloff 100 mm to the side.
# The fitted robe and the hair colliders use the same centre line.
PROFILES = {
    'Nangong-Wan': ([940,985,1025,1070,1130,1160,1210,1280,1340,1390,1440,1480,1560],
                    [82,68,51,36,29,30,42,54,58,54,44,38,34],
                    [15,18,22,30,45,47,40,30,17,15,18,18,15]),
    'Mei-Ning': ([1120,1180,1210,1240,1280,1320,1370,1410,1450,1480,1560],
                 [63,61,62,68,74,81,86,80,66,51,34],
                 [30,28,26,23,20,14,9,9,10,15,15]),
    'Song-Yu': ([1080,1120,1160,1210,1260,1310,1380,1440,1480,1560],
                [60,56,52,50,48,47,43,39,33,34],
                [0,6,8,8,9,13,15,22,24,15]),
    'Lu-Furen': ([980,1030,1080,1120,1170,1220,1260,1320,1370,1410,1460,1560],
                 [115,110,95,83,74,70,71,73,70,60,48,34],
                 [13,13,12,12,12,12,12,16,19,21,22,15]),
    'Yin-Yue': ([1090,1110,1150,1190,1240,1290,1350,1400,1450,1490,1560],
                [64,38,36,42,54,65,74,76,69,50,34],
                [36,35,35,32,29,25,21,20,20,20,15]),
    'Ziling-White': ([1110,1145,1175,1230,1300,1360,1410,1450,1480,1550],
                     [40,43,44,46,51,52,47,38,34,36],
                     [32,32,32,33,31,26,21,20,20,20]),
}


def centre_depth(key, y):
    from scipy.interpolate import PchipInterpolator
    heights,depths,_ = PROFILES[key]
    return PchipInterpolator(heights,depths)(np.clip(y,heights[0],heights[-1]))


def fit_back(key, pos, faces):
    """Keep the original drape and remove the relief left by the static locks."""
    x,y,z = pos.T
    u = abs(x)
    heights,_,bends = PROFILES[key]
    curve = np.interp(y,heights,bends)
    depth = centre_depth(key,y)
    keep = np.ones(len(faces),bool)
    if key == 'Nangong-Wan':
        split = np.interp(y,[1058,1100,1155,1179],[-37,-26,-21,-21])
        tail = (y>1058)&(y<1179)&(z<split)&(u<121)
        if tail.sum()<800 or u[tail].max()>110:
            raise ValueError("Unexpected Nangong-Wan waist topology")
        keep = ~tail[faces].all(1)
        x[:] *= 1-ramp(941,1053,y)*ramp(1310,1180,y)*ramp(-31,-69,z)*ramp(123,104,u)*.43
        mask = ramp(938,960,y)*ramp(1485,1455,y)*ramp(123,104,u)
        body = z>=split
        fit = ramp(1017,1055,y)*ramp(1214,1178,y)*body*ramp(34,0,z)
        depth -= 10*ramp(1041,1056,y)*ramp(1193,1181,y)*(~body)
        surface = -depth + curve*(x/100)**2
        z[:] += mask*(fit*(surface-z)+(1-fit)*np.maximum(0,surface-z))
        return keep
    if key == 'Mei-Ning':
        # A free hanging tip ends above the sash. Remove it up to the join,
        # then pull the remaining stump inside the intact back.
        split = np.interp(y,[1140,1210,1240,1250],[-66,-68,-73,-75])
        tail = (y>1151)&(y<1246)&(z<split)&(u<87)
        if tail.sum()<220 or u[tail].max()>84:
            raise ValueError('Unexpected Mei-Ning hair tip')
        keep = ~tail[faces].all(1)
        mask = ramp(1122,1135,y)*ramp(1512,1480,y)*ramp(109,83,u)
        depth -= 10*ramp(1279,1251,y)*ramp(1137,1150,y)*(z<split)
        x[:] *= 1-.61*ramp(1316,1248,y)*ramp(1152,1220,y)*mask*ramp(-68,-83,z)
    elif key == 'Song-Yu':
        # The inner and outer faces of the cape continue down into the hem.
        mask = ramp(1090,1115,y)*ramp(1510,1476,y)*ramp(124,105,u)
    elif key == 'Lu-Furen':
        mask = ramp(980,1030,y)*ramp(1490,1450,y)*ramp(95,68,u)
    elif key == 'Yin-Yue':
        # The silver tail below the waistband is part of the costume.
        mask = ramp(1092,1110,y)*ramp(1478,1440,y)*ramp(126,110,u)
        x[:] *= 1-.26*ramp(1340,1190,y)*mask*ramp(-27,-68,z)
    elif key == 'Ziling-White':
        mask = ramp(1100,1140,y)*ramp(1480,1440,y)*ramp(91,78,u)
    else:
        raise KeyError(key)
    surface = -depth + curve*(x/100)**2
    z[:] += mask*ramp(2,-9,z)*np.maximum(0,surface-z)
    return keep


def fit_ziling_back(pos, faces):
    """Separate the old ponytail from the waist before fitting the bodice."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    x,y,z = pos.T
    u = abs(x)
    # Between the two attachment points there are two closed cross sections.
    # Match coincident vertices at UV seams for the component test only.
    band = (y>=1096)&(y<=1255)
    subset = faces[band[faces].all(1)]
    _,inv = np.unique(pos.round(2),axis=0,return_inverse=True)
    inv = inv.ravel()
    f = inv[subset]
    edges = np.stack([f,np.roll(f,-1,axis=1)],axis=-1).reshape(-1,2)
    graph = coo_matrix((np.ones(len(edges)),edges.T),shape=(inv.max()+1,)*2)
    _,labels = connected_components(graph,directed=False)
    seed = np.argmin(np.linalg.norm(pos-[0,1160,-92],axis=1))
    tail = labels[inv]==labels[inv[seed]]
    if tail.sum()<1200 or (z[tail]>-14).any() or (u[tail]>85).any():
        raise ValueError("Ziling waist is not separated from the old ponytail")
    # Respect the original skirt and shoulder slope. Start from the real waist
    # and make the replacement cloth follow the same curve at both junctions.
    from scipy.interpolate import PchipInterpolator
    curve = PchipInterpolator([890,975,1050,1100,1155,1200,1250,1300,1350,1410,1450,1500],
                              [-84,-69,-53,-40,-32,-33,-37,-41,-44,-39,-32,-27])(y.clip(890,1500))
    target = curve + (u/100)**2 * np.interp(y,[975,1130,1200,1310,1390],[18,38,34,18,12])
    torso = ramp(1050,1085,y)*ramp(1296,1273,y)*ramp(115,86,u)
    surface = (z>np.interp(y,[1050,1096,1150,1255,1290],[-37,-14,-10,-13,-13])) & ~tail
    z[:] += surface*torso*ramp(43,14,z)*(target-z)
    # Bury the cut ends in the solid part of the torso. Drop the obsolete
    # isolated faces, keeping the original waist, sleeves and skirt.
    inside = ramp(1087,1097,y)*ramp(1266,1255,y)
    cap = target+inside*11*(~surface)
    limit = ramp(908,1000,y)*ramp(1490,1440,y)*ramp(110,82,u)
    z[:] += limit*np.maximum(0,cap-z)
    # The original rear lobe separates again above the feather collar.
    # Stop it inside the solid neck, leaving the live hair rig on the head.
    crown = (y>1439)&(z<-23)&(u<79)
    collar = ramp(1375,1440,y)*ramp(1493,1467,y)*ramp(104,57,u)
    keep_neck = (z>=-23)&(z<20)
    z[:] += collar*keep_neck*ramp(20,-7,z)*(target-z)
    bury = ramp(1415,1441,y)*ramp(84,65,u)*(~keep_neck & (z<0))
    z[:] += bury*(9-z)
    return ~(tail[faces].all(1)|crown[faces].all(1))


def close_cut(original, faces, keep):
    """Close each severed end with its own fan before relaxing the back."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    # Work only on removed triangles. Reverse their internal edge pairs cancel.
    ids, rev = np.unique(faces[~keep],return_inverse=True)
    points, first, weld = np.unique(original[ids].round(3),axis=0,return_index=True,return_inverse=True)
    tri = weld.ravel()[rev].reshape(-1,3)
    edges = np.stack([tri,np.roll(tri,-1,axis=1)],axis=-1).reshape(-1,2)
    _,idx,count = np.unique(np.sort(edges,axis=1),axis=0,return_index=True,return_counts=True)
    rim = edges[idx[count==1]]
    graph = coo_matrix((np.ones(len(rim)),rim.T),shape=(len(points),)*2)
    _,labels = connected_components(graph,directed=False)
    rims = np.unique(labels[rim[:,0]])
    if len(rims)!=2 or not np.array_equal(np.sort(rim[:,0]),np.sort(rim[:,1])):
        raise ValueError("Expected two closed hair cuts")
    available = np.setdiff1d(np.arange(len(points)),rim)
    caps = []
    for label in rims:
        ring = rim[labels[rim[:,0]]==label]
        center = points[ring[:,0]].mean(0)
        # Reuse an interior vertex, including its original waist skin weights.
        node = available[np.argmin(np.linalg.norm(points[available]-center,axis=1))]
        caps.append(ids[first[np.column_stack((ring,np.full(len(ring),node)))]])
    return np.vstack(caps)


def fair_panel(pos, original, faces, key):
    """Relax folded side ridges across UV seams without joining facing layers."""
    from scipy.sparse import coo_matrix
    x,y,z = original.T
    lo,hi,width = {
        'Song-Yu': (1090,1480,118), 'Yin-Yue': (1090,1450,125),
        'Mei-Ning': (1098,1470,100), 'Nangong-Wan': (945,1450,113),
        'Lu-Furen': (1010,1420,86), 'Ziling-White': (1130,1440,84)
    }[key]
    influence = ramp(lo,lo+25,y)*ramp(hi,hi-32,y)*ramp(width+6,width-7,abs(x))*ramp(3,-23,z)
    group = faces[(influence[faces]>0).any(1)]
    ids,rev = np.unique(group,return_inverse=True)
    _,first,weld = np.unique(original[ids].round(3),axis=0,return_index=True,return_inverse=True)
    weld = weld.ravel()
    tri = weld[rev].reshape(-1,3)
    edges = np.stack([tri,np.roll(tri,-1,axis=1)],axis=-1).reshape(-1,2)
    m = coo_matrix((np.ones(len(edges)),edges.T),shape=(len(first),)*2).tocsr()
    m = m+m.T
    m = m.multiply(1/np.asarray(m.sum(axis=1))).tocsr()
    points = pos[ids[first]].copy()
    strength = .53*influence[ids[first],None]
    if key == 'Lu-Furen':
        strength *= ramp(1090,1180,y[ids[first],None])
    for _ in range(240 if key in ('Mei-Ning','Nangong-Wan') else 34):
        points += strength*(m@points-points)
    if key in ('Mei-Ning','Nangong-Wan'):
        # Continue the sash through the attached ends. Match its intact sides.
        px,py,pz = points.T
        heights,_,bends = PROFILES[key]
        target = -centre_depth(key,py)+np.interp(py,heights,bends)*(px/100)**2
        if key=='Nangong-Wan':
            t = ramp(972,1010,py)*ramp(1300,1250,py)*ramp(92,65,abs(px))
        else:
            t = ramp(1100,1120,py)*ramp(1340,1300,py)*ramp(87,58,abs(px))
        pz += t*ramp(8,-1,pz)*(target-pz)*ramp(0,.12,influence[ids[first]])
    pos[ids] = points[weld]


def inset(pos, faces, use, height, width, half):
    """Re-triangulate the old attachment on the robe, preserving every rim edge."""
    from scipy.spatial import Delaunay
    x,y,z = pos.T
    inside = (x/width)**2+((y-height)/half)**2
    cut = ((inside<1)&(z<0))[faces].any(1)
    ids,rev = np.unique(faces[cut],return_inverse=True)
    points,first,weld = np.unique(pos[ids].round(3),axis=0,return_index=True,return_inverse=True)
    tri = weld.ravel()[rev].reshape(-1,3)
    def boundary(tri):
        edges = np.stack([tri,np.roll(tri,-1,axis=1)],axis=-1).reshape(-1,2)
        e,n = np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)
        return e[n==1]
    edges = boundary(tri)
    rim = np.unique(edges)
    adj = {v:[] for v in rim}
    for a,b in edges:
        adj[a].append(b)
        adj[b].append(a)
    order = [rim[0]]
    while len(order)<len(rim):
        nxt = [v for v in adj[order[-1]] if v not in order]
        if not nxt:
            raise ValueError('Disconnected rim')
        order.append(nxt[0])
    polygon = points[order,:2].copy()
    # Keep original samples for skinning. Retain one interior point per cell.
    candidates = np.where(inside[ids[first]]<.76)[0]
    _,pick = np.unique(np.rint(points[candidates,:2]/5),axis=0,return_index=True)
    verts = np.unique(np.r_[rim,candidates[pick],np.where(inside[ids[first]]>=.76)[0]])
    flat = verts[Delaunay(points[verts,:2]).simplices][:,::-1]
    center = points[flat,:2].mean(1)
    flat = flat[[cv2.pointPolygonTest(polygon,tuple(p),False)>=0 for p in center]]
    if not np.array_equal(boundary(flat),edges):
        raise ValueError("Discontinuous panel rim")
    return np.vstack((faces[~cut],ids[first[flat]])),np.r_[use[~cut],np.ones(len(flat),bool)]


def restore(a, key, image_bytes):
    """Replace only the old hair footprint. Duplicated seam vertices retain skinning."""
    g = a.g
    parts = g['meshes'][0]['primitives']
    p = parts[0]
    at = p['attributes']
    pos = a.read(at['POSITION'])*1000
    x,y,z = pos.T
    heights,widths = zip(*PANELS[key])
    width = np.interp(y,heights,widths)
    rear = ramp(-3,-18,z)
    region = ramp(heights[0]-7,heights[0]+3,y)*ramp(heights[-1]+10,heights[-1]-2,y)
    weight = ramp(width+6,width-3,abs(x))*rear*region
    faces = a.read(p['indices']).reshape(-1,3)
    use = weight[faces].max(1)>0
    # Both Ziling bodices turn inward behind the waist. The inner fold is
    # visible in profile even though it is in front of the model origin.
    if key in ("Ziling", "Ziling-White"):
        limit = 1140 if key == "Ziling-White" else 1090
        fold_edge = (y > limit) & (y < 1350) & (z < (28 if key=='Ziling' else 17)) & (abs(x) < (99 if key=='Ziling' else 86))
        use |= fold_edge[faces].any(1)
    if key == "Nangong-Wan":
        use |= ((y>938)&(y<1350)&(z<25)&(abs(x)<109))[faces].any(1)
    if not use.any() or use.mean()>(.47 if key=="Ziling-White" else .17):
        raise ValueError('Unexpected garment footprint '+key)
    back,_ = project(a,p,image_bytes)
    front = None if key in ('Song-Yu','Lu-Furen') else project(a,p,image_bytes,front=True)[0]
    atlas = panel(key,back,front)
    original = pos.copy()
    # Preserve original shoulders, lower the fused hair to the curved robe.
    if key == 'Ziling-White':
        # This extra shell covered the finished neck and both necklaces.
        inside = ramp(1440,1472,y)*ramp(-2,-18,z)*ramp(84,62,abs(x))
        x[:] *= 1-.61*inside
        z[:] += inside*(-10-z)
        # Tuck the bottom of the old shell behind the separate skirt.
        tuck = ramp(1193,1146,y)*ramp(-3,-21,z)*ramp(88,78,abs(x))
        x[:] *= 1-.17*tuck
        z[:] += tuck*(-34-z)
    keep = fit_ziling_back(pos,faces) if key == 'Ziling' else fit_back(key,pos,faces)
    if key in ('Mei-Ning','Nangong-Wan'):
        cap = close_cut(original,faces,keep)
        faces = np.vstack([faces[keep],cap])
        use = np.r_[use[keep],np.ones(len(cap),bool)]
    else:
        use,faces = use[keep],faces[keep]
    if key != "Ziling":
        fair_panel(pos,original,faces,key)
    attachments = {
        'Mei-Ning': [(1140,48,40),(1280,48,47)],
        'Nangong-Wan': [(1035,48,40),(1225,50,41)],
    }
    for height,width,half in attachments.get(key,[]):
        faces,use = inset(pos,faces,use,height,width,half)
    used = np.unique(faces[use])
    uv = np.column_stack((x[used]+165,TOP-y[used]))*RATE+.5
    uv /= atlas.shape[1::-1]
    if not np.all((uv>0)&(uv<1)):
        raise ValueError('Garment UVs outside baked panel: '+key)
    if key == "Ziling-White":
        # Collapse the old points underneath the real necklace.
        high = (y>1453) & (z<0) & (abs(x)<52)
        y[high] = 1453+(y[high]-1453)*.15
    if key != 'Ziling-White':
        x[:] *= 1-.38*ramp(1420,1500,y)*weight
    a.replace(at['POSITION'],pos/1000)
    if 'NORMAL' in at:
        # The old normals describe the curved hair shell, not the fitted back.
        # Average incident face normals across duplicated UV seam vertices.
        triangles = pos[faces]
        n = np.cross(triangles[:,1]-triangles[:,0],triangles[:,2]-triangles[:,0])
        _,index = np.unique(pos.round(3),axis=0,return_inverse=True)
        index = index.ravel()
        normals = np.zeros_like(pos)
        for col in faces.T:
            np.add.at(normals,index[col],n)
        normals = normals[index]
        length = np.linalg.norm(normals,axis=1)
        adjusted = a.read(at['NORMAL'])
        region = used[length[used]>1e-6]
        adjusted[region] = normals[region]/length[region,None]
        a.replace(at['NORMAL'],adjusted)
    # The outer face ring blends back to the untouched original material.
    p['indices'] = a.append(faces[~use].reshape(-1,1),'SCALAR',component=5125)
    patch = {k:a.append(a.read(at[k])[used],g['accessors'][at[k]]['type'],
                         bounds=k=='POSITION',component=5123 if k=='JOINTS_0' else 5126)
             for k in ('POSITION','NORMAL','JOINTS_0','WEIGHTS_0')}
    patch['TEXCOORD_0'] = a.append(uv,'VEC2')
    material = add_material(a,atlas,'Restored back',g['materials'][p['material']].get('doubleSided',False))
    indices = a.append(np.searchsorted(used,faces[use]).reshape(-1,1),'SCALAR',component=5125)
    parts.append(dict(attributes=patch,material=material,indices=indices))


def add_material(a, atlas, name, double_sided):
    g = a.g
    ok,png = cv2.imencode('.png',atlas)
    if not ok:
        raise ValueError('Failed to bake '+name)
    a.binary.extend(b'\0'*(-len(a.binary)%4))
    g['bufferViews'].append(dict(buffer=0,byteOffset=len(a.binary),byteLength=png.nbytes))
    a.binary.extend(png.tobytes())
    g['images'].append(dict(bufferView=len(g['bufferViews'])-1,mimeType='image/png'))
    g['textures'].append(dict(source=len(g['images'])-1))
    g['materials'].append(dict(name=name,doubleSided=double_sided,
        pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=1,baseColorTexture=dict(index=len(g['textures'])-1)),
        extensions={'KHR_materials_unlit':{}}))
    return len(g['materials'])-1
