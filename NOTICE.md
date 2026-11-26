# NOTICE

本仓库的代码以 MIT 授权发布，但其中包含或衍生自第三方作品，列出如下。

## 模型

`extension/model/ddddocr.ort`

- 来源：[sml2h3/ddddocr](https://github.com/sml2h3/ddddocr)（作者 sml2h3、kerlomz）
- 许可：MIT（见上游 LICENSE；更早版本曾为 Apache-2.0）
- 改动：从通用 OCR 模型裁出 62 个英数字符 + 1 个 CTC blank 共 63 类输出层，重排 Gemm 权重，导出为 ONNX，再用 ONNX Runtime 离线工具转成 `.ort`

## 推理运行时

`extension/ort/*`

- 来源：[microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) 的 Web 发行物（`ort.wasm.min.mjs` 及 wasm-only 后端）
- 许可：MIT

## 架构与交互参考（未复制代码）

- [2captcha-solver](https://github.com/2captcha/2captcha-solver)（MIT）：hunter / interceptor / processor 分层，验证码集合 + 主脚本轮询
- [hyper-captcha-solver](https://github.com/ImranDev3/hyper-captcha-solver)（MIT）：纯本地 OCR、零后端的产品形态
- [NopeCHA](https://github.com/NopeCHA/nopecha-extension)：页面内小角标、不打断用户的交互方式
- [buster](https://github.com/dessant/buster)（GPL-3.0）：用户主导、不主动触发的原则（仅思路，未使用其代码）

## 测试素材

`tools/8205.jpg`、`tools/8dfg.jpg` 为本项目自建的测试验证码图片。
