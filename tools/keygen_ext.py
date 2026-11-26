"""从打包生成的 PEM 私钥里导出扩展公钥（写进 manifest 的 "key"），并算出稳定的扩展 ID。

用法：python keygen_ext.py <pem 路径>
"""
import base64, hashlib, sys
from cryptography.hazmat.primitives import serialization


def main(pem_path):
    with open(pem_path, "rb") as f:
        priv = serialization.load_pem_private_key(f.read(), password=None)
    spki = priv.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    key_b64 = base64.b64encode(spki).decode()
    digest = hashlib.sha256(spki).hexdigest()[:32]
    ext_id = "".join(chr(ord("a") + int(c, 16)) for c in digest)
    print("KEY=" + key_b64)
    print("ID=" + ext_id)
    return key_b64, ext_id


if __name__ == "__main__":
    main(sys.argv[1])
