"""Convert YOLOP's ONNX file into the small graph format src/net.js runs.

    pip install onnx numpy
    python tools/convert_yolop.py /path/to/YOLOP/weights/yolop-320-320.onnx model/

Writes yolop-lane.json (graph) and yolop-lane.bin (float16 weights). Only the lane and vehicle
heads are kept. These rewrites give the same numbers with far fewer GPU passes:
  * the input "Focus" slicing plus the first 3x3 conv becomes one 6x6 stride-2 conv
  * batch-norm after a concat is folded into the convs feeding that concat
  * hard-swish (Add/Clip/Div/Mul) and leaky-relu become an activation on the conv before them
  * 5/9/13 max-pools become three chained 5x5 pools
"""
import json
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

LANE_OUT = "lane_line_seg"
DET_OUTS = ["1159", "1257", "1355"]  # raw vehicle-head convs at strides 8, 16, 32


def main(src, dst):
    model = onnx.load(src)
    g = model.graph
    init = {t.name: numpy_helper.to_array(t) for t in g.initializer}
    for n in g.node:
        if n.op_type == "Constant":
            init[n.output[0]] = numpy_helper.to_array(n.attribute[0].t)
    producer = {o: n for n in g.node for o in n.output}
    consumers = {}
    for n in g.node:
        for i in n.input:
            consumers.setdefault(i, []).append(n)
    attrs = lambda n: {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}

    nodes, done, weights = [], {}, []

    def emit(op, inputs, **kw):
        nodes.append({"op": op, "in": inputs, **kw})
        return len(nodes) - 1

    def hswish_source(mul):
        """Mul(x, Div(Clip(Add(x, 3)), 6)) -> x, else None."""
        if mul.op_type != "Mul":
            return None
        x, d = mul.input
        div = producer.get(d)
        if div is None or div.op_type != "Div":
            return None
        clip = producer[div.input[0]]
        add = producer[clip.input[0]]
        assert clip.op_type == "Clip" and add.op_type == "Add" and add.input[0] == x
        assert float(init[add.input[1]]) == 3 and float(init[div.input[1]]) == 6
        return x

    def conv(node, act, scale=None, shift=None):
        a = attrs(node)
        w = init[node.input[1]].astype(np.float32)
        b = init[node.input[2]].astype(np.float32) if len(node.input) > 2 else np.zeros(w.shape[0], np.float32)
        assert a.get("group", 1) == 1 and set(a.get("dilations", [1])) == {1}
        stride, pad = a["strides"][0], a["pads"][0]
        if scale is not None:
            w, b = w * scale[:, None, None, None], b * scale + shift
        up = producer.get(node.input[0])
        if up is not None and up.op_type == "Concat" and all(producer[i].op_type == "Slice" for i in up.input):
            w, stride, pad, source = fold_focus(up, w)
        else:
            source = node.input[0]
        x = build(source)
        weights.append(w.transpose(2, 3, 1, 0))  # OIHW -> HWIO
        weights.append(b)
        return emit("conv", [x], w=len(weights) - 2, b=len(weights) - 1, stride=stride, pad=pad, act=act)

    def fold_focus(concat, w):
        offs = []
        for name in concat.input:  # two chained slices, one per spatial axis
            s2 = producer[name]
            s1 = producer[s2.input[0]]
            start = {int(init[s.input[3]][0]): int(init[s.input[1]][0]) for s in (s1, s2)}
            offs.append((start[2], start[3]))
            source = s1.input[0]
        o, _, k, _ = w.shape
        big = np.zeros((o, 3, 2 * k, 2 * k), np.float32)
        for q, (dy, dx) in enumerate(offs):
            big[:, :, dy::2, dx::2] = w[:, 3 * q : 3 * q + 3]
        return big, 2, 2 * (k // 2), source

    def build(name):
        if name in done:
            return done[name]
        if name == "images":
            r = emit("input", [])
            done[name] = r
            return r
        n = producer[name]
        src = hswish_source(n)
        if src is not None:
            r = conv(producer[src], "hswish")
        elif n.op_type == "Conv":
            r = conv(n, "none")
        elif n.op_type == "LeakyRelu":  # LeakyRelu(BN(Concat(conv, conv)))
            assert abs(attrs(n)["alpha"] - 0.1) < 1e-6
            bn = producer[n.input[0]]
            cat = producer[bn.input[0]]
            gamma, beta, mean, var = (init[i].astype(np.float32) for i in bn.input[1:5])
            sc = gamma / np.sqrt(var + attrs(bn)["epsilon"])
            sh = beta - mean * sc
            parts, at = [], 0
            for i in cat.input:
                c = producer[i]
                m = init[c.input[1]].shape[0]
                parts.append(conv(c, "leaky", sc[at : at + m], sh[at : at + m]))
                at += m
            r = emit("concat", parts)
        elif n.op_type == "Add":
            r = emit("add", [build(i) for i in n.input])
        elif n.op_type == "Concat":
            pools = [producer[i] for i in n.input[1:]]
            if all(p.op_type == "MaxPool" for p in pools):
                assert [attrs(p)["kernel_shape"][0] for p in pools] == [5, 9, 13]
                x = build(n.input[0])
                p1 = emit("pool5", [x])
                p2 = emit("pool5", [p1])
                r = emit("concat", [x, p1, p2, emit("pool5", [p2])])
            else:
                r = emit("concat", [build(i) for i in n.input])
        elif n.op_type == "Resize":
            r = emit("up2", [build(n.input[0])])
        elif n.op_type == "Sigmoid":
            r = emit("sigmoid", [build(n.input[0])])
        else:
            raise SystemExit(f"unhandled op {n.op_type}")
        done[name] = r
        return r

    sys.setrecursionlimit(10000)
    lane = build(LANE_OUT)
    dets = [build(d) for d in DET_OUTS]

    blob, table, at = [], [], 0
    for w in weights:
        f16 = w.astype(np.float16)
        assert np.isfinite(f16).all()
        table.append({"shape": list(w.shape), "offset": at})
        blob.append(f16.tobytes())
        at += f16.size
    out = Path(dst)
    out.mkdir(parents=True, exist_ok=True)
    (out / "yolop-lane.bin").write_bytes(b"".join(blob))
    (out / "yolop-lane.json").write_text(
        json.dumps({"lane": lane, "det": dets, "nodes": nodes, "weights": table}, separators=(",", ":"))
    )
    ops = {}
    for n in nodes:
        ops[n["op"]] = ops.get(n["op"], 0) + 1
    print(f"{len(nodes)} nodes {ops}, {at/1e6:.2f}M weights, {at*2/1e6:.1f} MB")


if __name__ == "__main__":
    main(*sys.argv[1:3])
