"""在带标注的公开验证码数据集上评估模型准确率。

用法：
  python eval_accuracy.py --model <onnx> --kelab <目录> --lcsd <lcsd 的 4-characters-captcha 目录> --out result.json
"""
import argparse, glob, json, os, sys
import cv2
import numpy as np
import onnxruntime as ort

# 与扩展里 offscreen.js 完全一致的 63 类（首项为 CTC blank）
CHARSET = [''] + list('6fpLYw3FmXGxiTNvcBnQHKWPrlEZs2zDO41tbou9j085eARgkSI7dVJahqUMyC')
IDX = {c: i for i, c in enumerate(CHARSET) if c}
W, H = 200, 64


def preprocess(path):
    img = cv2.imread(path, cv2.IMREAD_COLOR)
    if img is None:
        return None
    img = cv2.resize(img, (W, H))
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    x = (gray.astype(np.float32) - 127.5) / 127.5
    return x.reshape(1, 1, H, W)


def decode(logits):
    # logits: (T, 1, C) 或 (T, C)
    arr = np.asarray(logits)
    if arr.ndim == 3:
        arr = arr[:, 0, :]
    idx = arr.argmax(axis=1)
    last = -1
    chars = []
    for t in idx:
        if t != last and t != 0:
            chars.append(CHARSET[t] if t < len(CHARSET) else '?')
        last = t
    return ''.join(chars)


def levenshtein(a, b):
    m, n = len(a), len(b)
    dp = list(range(n + 1))
    for i in range(1, m + 1):
        prev, dp[0] = dp[0], i
        for j in range(1, n + 1):
            cur = dp[j]
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] != b[j - 1]))
            prev = cur
    return dp[n]


def run(sess, items, name):
    out_name = sess.get_outputs()[0].name
    total = exact = exact_cs = 0
    cer_sum = 0.0
    misses = []
    for path, label in items:
        x = preprocess(path)
        if x is None:
            continue
        pred = decode(sess.run([out_name], {sess.get_inputs()[0].name: x})[0])
        total += 1
        a, b = pred.upper(), label.upper()
        cer_sum += levenshtein(a, b) / max(1, len(b))
        if a == b:
            exact += 1
            if pred == label:
                exact_cs += 1
        elif len(misses) < 12:
            misses.append((os.path.basename(path), label, pred))
    res = {
        "set": name,
        "images": total,
        "exact_match": round(exact / total * 100, 2) if total else 0,
        "exact_match_case_sensitive": round(exact_cs / total * 100, 2) if total else 0,
        "char_acc": round((1 - cer_sum / total) * 100, 2) if total else 0,
        "misses": misses,
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--kelab", default="")
    ap.add_argument("--lcsd", default="")
    ap.add_argument("--out", default="")
    a = ap.parse_args()

    sess = ort.InferenceSession(a.model, providers=["CPUExecutionProvider"])
    results = []

    if a.kelab:
        items = []
        for p in glob.glob(os.path.join(a.kelab, "**", "*.jpg"), recursive=True):
            label = os.path.basename(p).split("_")[0]
            if all(c in IDX for c in label):
                items.append((p, label))
        results.append(run(sess, items, "Kelab/captcha_dataset（4 位小写+数字，共 %d 张）" % len(items)))

    if a.lcsd:
        labels = {}
        with open(os.path.join(a.lcsd, "data.txt"), encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                parts = line.split()
                if len(parts) >= 2:
                    labels[parts[0]] = parts[1]
        imgs = glob.glob(os.path.join(a.lcsd, "images", "*.*"))

        def build(filter_vocab):
            out = []
            for p in imgs:
                key = os.path.splitext(os.path.basename(p))[0]
                lab = labels.get(key)
                if not lab or len(lab) != 4:
                    continue
                if filter_vocab and any(c not in IDX for c in lab):
                    continue
                out.append((p, lab))
            return out

        results.append(run(sess, build(True), "LCSD（仅字符集内的 4 位样本）"))
        results.append(run(sess, build(False), "LCSD（全部 4 位样本，含 % # 等集外字符）"))

    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=2)
        print("saved", a.out)


if __name__ == "__main__":
    main()
