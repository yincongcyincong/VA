"""VRM buffer and transform helpers used by Hunyuan body assembly."""
import json
import struct

import numpy as np


class Glb:
    def __init__(self, raw):
        assert raw[:4] == b'glTF' and struct.unpack_from('<I', raw, 8)[0] == len(raw)
        length = struct.unpack_from('<I', raw, 12)[0]
        self.g = json.loads(raw[20:20 + length])
        self.binary = bytearray(raw[28 + length:])

    def read(self, index):
        a = self.g['accessors'][index]
        v = self.g['bufferViews'][a['bufferView']]
        dtype = {5126: '<f4', 5123: '<u2', 5125: '<u4', 5121: 'u1'}[a['componentType']]
        width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        dt = np.dtype(dtype)
        result = np.ndarray((a['count'], width), dtype=dt, buffer=self.binary,
                            offset=v.get('byteOffset', 0) + a.get('byteOffset', 0),
                            strides=(v.get('byteStride', dt.itemsize * width), dt.itemsize)).copy()
        if a.get('normalized') and a['componentType'] != 5126:
            result = result.astype(float) / np.iinfo(dt).max
        return result

    def append(self, values, kind='VEC3', bounds=False, component=5126):
        values = np.asarray(values, dtype={5126: '<f4', 5123: '<u2', 5125: '<u4'}[component])
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        self.g['bufferViews'].append({'buffer': 0, 'byteOffset': len(self.binary), 'byteLength': values.nbytes})
        self.binary.extend(values.tobytes())
        a = {'bufferView': len(self.g['bufferViews']) - 1, 'componentType': component,
             'count': len(values), 'type': kind}
        if bounds:
            a.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        self.g['accessors'].append(a)
        return len(self.g['accessors']) - 1

    def replace(self, index, values):
        """Replace a dense accessor without disturbing other meshes or UVs."""
        a = self.g['accessors'][index]
        if a.get('sparse') or a.get('normalized'):
            raise ValueError('Only dense, unnormalized accessors can be replaced')
        v = self.g['bufferViews'][a['bufferView']]
        original = self.read(index)
        values = np.asarray(values, dtype=original.dtype)
        if values.shape != original.shape:
            raise ValueError('Accessor replacement must retain its shape')
        output = np.ndarray(original.shape, dtype=original.dtype, buffer=self.binary,
                            offset=v.get('byteOffset', 0) + a.get('byteOffset', 0),
                            strides=(v.get('byteStride', original.dtype.itemsize * original.shape[1]),
                                     original.dtype.itemsize))
        output[:] = values
        if 'min' in a or 'max' in a:
            a.update(min=values.min(0).tolist(), max=values.max(0).tolist())

    def save(self, path):
        self.binary.extend(b'\0' * (-len(self.binary) % 4))
        self.g['buffers'][0]['byteLength'] = len(self.binary)
        js = json.dumps(self.g, ensure_ascii=False, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        raw = struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(self.binary))
        raw += struct.pack('<I4s', len(js), b'JSON') + js
        raw += struct.pack('<I4s', len(self.binary), b'BIN\0') + self.binary
        path.write_bytes(raw)


def local_matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    m = np.eye(4)
    m[:3, :3] = np.array([[1 - 2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                          [2*(x*y+z*w), 1 - 2*(x*x+z*z), 2*(y*z-x*w)],
                          [2*(x*z-y*w), 2*(y*z+x*w), 1 - 2*(x*x+y*y)]]) @ np.diag(node.get('scale', [1, 1, 1]))
    m[:3, 3] = node.get('translation', [0, 0, 0])
    return m
