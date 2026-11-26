# ddddocr-browser

浏览器里跑的英数验证码识别扩展。模型和推理全部在本地，**不联网、不上传、无后端账号**。

Chrome / Edge 均可（MV3，手动加载，不上商店）。

![弹窗](screenshots/popup.png)

## 特性

| | |
| --- | --- |
| 纯本地 | ONNX Runtime WebAssembly，模型 19.8 MB 直接打进扩展包，运行期零网络请求 |
| 速度 | 单张 39–56 ms（CPU，wasm 单线程） |
| 体积 | 解压 34 MB / ZIP 22 MB，解压即用 |
| 交互 | 图片右下角小圆点 → 识别 → 结果胶囊 → 收成 ✓（点一下复制） |
| 自动 | 高分候选自动识别并回填最近的输入框，可选自动提交 |
| 快捷键 | `Alt + Shift + V` 识别当前页面前 3 个候选 |

## 安装

**Windows 一键安装**：下载 Release 里的 `ddddocr-browser-v1.0.2.zip`，解压 → 双击 `一键安装.bat`。脚本会把扩展复制到 `%LOCALAPPDATA%\ddddocr-browser\extension` 并打开扩展页，你只需开「开发者模式」→「加载已解压的扩展程序」→ 选中该目录。

**手动加载**：浏览器打开 `chrome://extensions`（Edge 为 `edge://extensions`）→ 开「开发者模式」→「加载已解压的扩展程序」→ 选中扩展目录 → 固定到工具栏。

**不装直接试用**：双击 `试用-带助手启动.bat`，用独立配置目录启动浏览器并预载扩展，不动你现有的浏览器与登录态。

扩展 ID 固定为 `hidplldmgmdilgdnonafafadfbbhcbnd`（manifest 里带了公钥），覆盖目录后点「重新加载」即可升级，配置与统计保留。

> Chromium 137 之后，非商店 CRX 与 `--load-extension` 在 Chrome 正式版受限，所以不存在"点一下装进日常浏览器"的办法。Release 里的 `.crx` 用固定密钥自签、ID 与上面一致，主要用于企业策略下发；私钥不入库。

从源码安装：直接用 `extension/` 目录加载即可。

## 使用

![三种用例](screenshots/three-cases.png)

页面上出现疑似验证码的图片时，图片右下角会出现一个 17px 的半透明小圆点「识」。

- 点它 → 识别 → 填入最近的输入框 → 结果胶囊显示 2 秒后收成「✓」，点「✓」复制
- 分数 ≥ 80 的候选（有关键词且有输入框）自动识别，不用点
- 分数 ≥ 55 但不满足自动条件的（比如没关键词、只是贴着输入框）只显示小圆点，点一下才动

| 开关 | 作用 |
| --- | --- |
| 启用 | 关闭后页面不再出现任何悬浮按钮 |
| 自动识别 | 高分候选自动识别，关闭后只能手动点 |
| 自动提交 | 填完 0.45 秒后点击表单里的「提交 / 登录 / 确定」按钮，默认关闭 |

![结果胶囊](screenshots/result-badge.png)
![收成对勾](screenshots/done-dot.png)

## 它是怎么工作的

```
content.js (页面侧)                      background.js (SW)            offscreen.html
┌──────────────────────────┐            ┌──────────────────┐          ┌─────────────────────────┐
│ 打分找图（hunter）        │            │ 创建/复用        │          │ ORT wasm-only            │
│ 取图 → dataURL           │  va:solve  │ offscreen 文档   │  转发    │ 常驻 InferenceSession     │
│ 回填 + 可选提交（filler） │ ─────────► │ 截图兜底         │ ───────► │ 灰度/双线性 → 1×64×200   │
│ 悬浮按钮 / 状态机         │ ◄───────── │                  │ ◄─────── │ CTC 贪心解码 → text/conf │
└──────────────────────────┘            └──────────────────┘          └─────────────────────────┘
```

几个绕不开的坑，代码里都已经处理：

- **MV3 service worker 拿不到 `navigator.gpu`**，所以推理放在 offscreen 文档里
- **CSP 必须放 `'wasm-unsafe-eval'`**，否则建会话直接失败
- **`chrome.runtime.sendMessage` 是 JSON 序列化**，`ArrayBuffer` / `TypedArray` 传不过去，图片统一转 dataURL 字符串
- **offscreen 拿不到 `chrome.storage`**，模型加载信息由它回传 SW，再由 SW 落库
- **图片常常晚于首扫才加载完**，靠 `MutationObserver` + `load` 捕获 + 2.5 秒兜底轮询补扫

## 性能实测

本机 AMD 集显（gcn-5）、Edge 158 / Chromium 158、ORT Web 1.31.1，输入 1×64×200：

| 方案 | 耗时 | 结论 |
| --- | --- | --- |
| 原生 ORT CPU（Python） | 4.3–4.9 ms | 参考基线 |
| **浏览器 WASM 单线程** | **41–46 ms** | 采用 |
| 浏览器 WASM 2 / 4 线程 | 42.9 / 40.9 ms | 无收益（LSTM 串行） |
| 浏览器 WebGPU | 110 ms（首帧 342 ms，建档 1.1 s） | 比 WASM 慢 2.5 倍，放弃 |
| 纯卷积对照（无 LSTM） | WebGPU 10.9 ms / WASM 34.7 ms | GPU 赢卷积，输在 LSTM |
| INT8 量化（ORT QDQ） | 40.9 ms / 16.99 MB | 不提速，只省 2.7 MB，放弃 |

原因很直接：模型 5.17 M 参数里 **LSTM 的 W、R 各 8.39 MB，合计 16.81 MB，占 81%**，而 LSTM 在 WebGPU 上是一条串行长链，把卷积省下的时间全吃回去了。所以「CPU + fp32 + wasm」是唯一正确解。

包体侧做了两件事，实测有效：

1. 只打 wasm 版运行时（去掉 webgpu bundle，避免额外拉 jsep 29.5 MB / asyncify 28.8 MB）。
2. 模型转 `.ort`（预编译格式）：建档从 49–52 ms 降到 **25–28 ms**，推理不变。

更细的数据见 [docs/BENCHMARK.md](docs/BENCHMARK.md)。

## 识别准确率

在两个公开、带标注的真实业务验证码数据集上跑（脚本 `tools/eval_accuracy.py`，细节见 [docs/ACCURACY.md](docs/ACCURACY.md)）：

| 数据集 | 图片 | 整词一致（不分大小写） | 整词一致（区分大小写） | 字符准确率 |
| --- | --- | --- | --- | --- |
| Kelab（4 位小写+数字） | 4700 | 83.45 % | 47.21 % | 95.39 % |
| LCSD（4 位，字符集内样本） | 737 | 96.20 % | 21.85 % | 99.02 % |
| LCSD（全部，含 `# < ? %` 集外字符） | 5990 | 11.84 % | 2.69 % | 62.46 % |

两个结论：

- **大小写是最大隐性失分点**：模型常把 `hkfe` 读成 `hKff`——字符对、大小写错。所以有「输出大小写」开关，站点只认小写时选「小写」。
- **第三行不是模型差，是字符集边界**：那些符号模型里根本没有对应的类，只能换模型，调参救不回来。

## 模型

- 来自 [ddddocr](https://github.com/sml2h3/ddddocr)（MIT）的常用 OCR 模型，裁成本项目需要的 **63 类**（1 个 CTC blank + 62 个英数字符）
- 输入 1×64×200 灰度，预处理 `(pixel-127.5)/127.5`；输出 `25×63`，CTC 贪心解码
- 58 个节点：Conv 21 / Sigmoid 11 / Mul 11（Swish 拆成 Sigmoid×Mul）/ Add 8 / Transpose 2 / Reshape 3 / LSTM 1（bidirectional, hidden 512）/ Gemm 1

裁剪时踩过一个坑，也顺手修好了：仓库里早先那份 `cropped_alnum_final.onnx` 的输出层是错的（用了 8210 类的旧字符表取 Gemm 的 63 行，真实字符的分数被压到 7~17，argmax 全落到 blank，解码永远是空串）。正确做法是按原 8210 类表的索引顺序重排，再取 `keep = [0] + [这 62 个字符的索引]` 对应的行。现在的 `ddddocr.ort` 输出与 ncnn INT8 版逐值对齐。

## 借鉴了谁

接口层照抄了开源验证码插件的成熟做法，代码是重写的：

- **[2captcha-solver](https://github.com/2captcha/2captcha-solver)**（MIT）：每类验证码拆成 hunter / interceptor / processor 三件套，找到的验证码注册进一个集合、主脚本轮询。本项目对应 `scoreImage`（hunter）→ `grab`（interceptor）→ `fill` / `submitNear`（processor），`records` Map 就是那个集合。
- **[hyper-captcha-solver](https://github.com/ImranDev3/hyper-captcha-solver)**（MIT）：纯本地 OCR、零后端。本项目同样不带任何服务器，只是把 Tesseract 换成了 ONNX。
- **[NopeCHA](https://github.com/NopeCHA/nopecha-extension)**：UI 只在页面里渲染小角标，不弹窗不打断。本项目的小圆点 / 胶囊 / ✓ 是同一思路。
- **[buster](https://github.com/dessant/buster)**（GPL-3.0）：默认「用户主导」，不主动乱动。本项目用 55 / 80 双阈值实现同一效果——**只借鉴交互思路，没有使用它的任何代码**（协议也不同，避免传染）。

自己的部分：模型输出层修复与 63 类裁剪、wasm-only 运行时精简 + `.ort`、`ctc` 解码与置信度、手写双线性灰度与 Python 参考逐值对齐、以及 WebGPU / INT8 / 多线程三组否决实验。

## 已知限制

- 只认 **62 个英数字符**、4–5 位的图片验证码；中文、算术题、滑块、点选、旋转强干扰码不支持
- 字体 / 干扰线与训练集差太远的站点，识别率会掉
- 首次识别要加载 20 MB 模型，约 1 秒（已做预热：页面一出现候选就开始加载）
- 跨域图片若既不能 fetch 也不能画到 canvas，会退化为截图裁剪，此时要求页面可见
- 只在自建测试页上做过端到端验证（3/3），**尚未在真实站点做规模测试**

## 路线图

- [ ] per-domain 白名单 / 黑名单
- [ ] 失败重试与低置信度提示（换一张图再试）
- [ ] 可选的中文模型 / 更大字符集
- [ ] Chrome Web Store 之外的一键安装脚本（CRX 自签）

## 免责声明

本项目用于**自有系统或已获授权页面**的自动化测试、辅助输入，请遵守目标站点的服务条款与当地法律法规。请勿用于绕过安全机制、批量注册、刷量等用途，由此产生的一切后果由使用者承担。

## License

代码 MIT。模型来自 ddddocr（MIT），归属与许可见 [NOTICE.md](NOTICE.md)。
