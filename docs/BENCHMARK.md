# 性能实测记录

环境：AMD 集显 gcn-5 / Windows / Edge 158（Chromium 158）/ ONNX Runtime Web 1.31.1
输入：1×64×200 灰度，预处理 `(px-127.5)/127.5`
样本：`8205.jpg`（70×30）、`8dfg.jpg`（170×68）

## 1. 推理后端对比

| 后端 | 单张耗时 | 首帧 / 建档 | 备注 |
| --- |  --- | --- | --- |
| 原生 ORT CPU（Python 1.24.3） | 4.3–4.9 ms | — | 基线 |
| WASM 单线程（浏览器） | 41–46 ms | 会话 285–962 ms | 采用 |
| WASM 2 线程 | 42.9 ms | — | SAB 可用，但无收益 |
| WASM 4 线程 | 40.9 ms | — | 同上 |
| WebGPU fp32 | 110 ms | 342 ms / 建档 1.1 s | 比 WASM 慢 2.5× |
| 纯卷积对照 `cnn_only.onnx` | WebGPU 10.9 ms / WASM 34.7 ms | — | 说明瓶颈在 LSTM |

结论：WebGPU 在卷积上快 3.2 倍，但在 LSTM 上慢约 99 ms，净值反而变慢。多线程对串行 LSTM 无效。

## 2. 量化对比（ORT QDQ INT8）

| 版本 | 体积 | 耗时 | 是否可用 |
| --- | --- | --- | --- |
| fp32 | 20.69 MB | 44.2 ms | ✅ |
| per-tensor INT8 | 16.99 MB | 40.9 ms | ✅ 但只省 2.7 MB，无提速 |
| per-channel INT8 | 17.02 MB | — | ❌ ort-web 建会话失败：`Unrecognized attribute: axis for operator DequantizeLinear` |

原因：ORT 的 QDQ 量化不会重写 LSTM 的 MatMul，81% 的参数（16.81 MB）原样保留。

## 3. 包体优化

| 项 | 优化前 | 优化后 |
| --- | --- | --- |
| 运行时 JS + wasm | webgpu bundle 会额外抓 jsep 29.52 MB、asyncify 28.75 MB | 只留 `ort.wasm.min.mjs` 53,725 B + 胶水 24,738 B + wasm 14,848,852 B（gzip 约 3.82 MB） |
| 模型格式 | `.onnx` 建档 49–52 ms | `.ort` 20,722,000 B，建档 25–28 ms，推理不变 |

## 4. 端到端

无头 Edge `--load-extension` + 本地测试页，三种用例：

| 用例 | 结果 | 耗时 | 置信度 |
| --- | --- | --- | --- |
| 普通同源图片（关键词 + 表单） | `8205` 自动识别并回填 | 39–41 ms | 100% |
| canvas 绘制（`toDataURL` 取像素） | `8205` 手动触发回填 | 42–48 ms | 100% |
| 无关键词、仅靠位置（170×68） | `8DFG` 手动触发回填 | 45–56 ms | 86% |

JS 侧手写双线性缩放 + 灰度得到的输入统计与 Python 参考实现一致（μ 0.339 / 0.5，参考 0.336 / 0.499）。
