# Reward-Shaper 0.2.0 · 可分享体验包

Reward-Shaper 是一个独立的离线轨迹与奖励分析工具。它把 **trajectory bag（记录的状态、动作和轨迹）**、**reward 配置**与**逐步计算结果**放在一起，帮助你理解：沿着同一条轨迹，各项奖励在哪里产生、贡献多大、换一组奖励参数后会如何变化。

可以播放和拖动时间轴，查看每步 reward、正负堆叠面积图和单项曲线，让三维轨迹按 reward 着色，并对比同一轨迹的两种 reward 配置。没有三维位姿的数据也能查看状态曲线。

![同一轨迹的奖励配置对比](source/docs/images/graft-profile-comparison.png)

上图来自 GRAFT 实际接入；包内提供的是可自由重复生成的合成示例，不包含该项目的真实实验数据或训练权重。

## 1. 五分钟打开示例

**需要 Python 3.11 或更高版本。首次安装需要联网下载 Python 依赖，安装后查看已有数据不需要联网。** 不需要 Node.js、GPU、Torch、ROS、GRAFT、POKRION 或仿真器。本 ZIP 包含预构建查看器，但不包含 Python 解释器和各平台依赖安装包，因此不是完全离线安装包。

先完整解压 ZIP。在解压后的目录（与本 README、`start.py` 同级）打开终端：

**Linux / macOS：**

```bash
python3 start.py
```

**Windows PowerShell：**

```powershell
py -3 start.py
```

脚本首次会在当前目录创建独立的 `.viewer-venv` 并安装查看器，不改变你的训练环境。出现启动提示后，在浏览器打开 **http://127.0.0.1:18765**。终端保持运行，按 `Ctrl+C` 停止。以后再次执行同一条命令即可。

若端口已占用：`python3 start.py --port 18766`，然后访问对应端口。Windows 把命令中的 `python3` 换为 `py -3`。若安装中断，重新运行即可；需要修复环境时添加 `--reinstall`。

Linux 若提示 `ensurepip` / `venv` 不可用，请先通过系统包管理器安装与当前 Python 对应的 venv 支持，再运行脚本。解压目录需要可写；请勿直接在压缩包内部运行。

## 2. 建议体验顺序

1. 在左侧选择 `spatial-demo` 下的录制和回合。播放或拖动时间轴，观察三维轨迹与右侧 reward 数值、曲线同步变化。
2. 在堆叠面积图中查看正、负贡献；点击图例筛选奖励项，点击曲线跳转到对应时刻。切换轨迹着色项，查看奖励的空间分布。
3. 选择 `state-only` / `swing`。选择 A 奖励配置，点击“比较同一轨迹”，将 B 切换到另一组“动作变化权重”。两份结果共用同一条轨迹，差异来自 reward 权重。
4. 初始帧没有动作奖励，显示 `—`；缺失奖励不会按零填补。无空间数据时显示状态曲线。

三维示例是合成运动，不代表训练效果。`state-only` 是简单摆运动，包含 200 个 transition，以及动作变化权重为 0.1 和 1.0 的两组配置与预计算结果。它演示带历史动作依赖的离线奖励计算。

页面支持删除录制：确认后会移入数据根目录的 `.trash`，不是永久清空。请保留你的重要数据副本。

## 3. 文件里有什么

| 路径 | 用途 |
| --- | --- |
| `start.py` | 跨平台首次安装与启动入口 |
| `wheel/reward_shaper-0.2.0-py3-none-any.whl` | 包含网页静态资源的 Python 安装包 |
| `recordings/spatial-demo/` | 三维轨迹与逐步奖励的合成录制 |
| `recordings/state-only/` | 无空间状态 bag、两组配置及计算结果 |
| `source/` | Python SDK、网页源码、测试、文档及构建脚本 |
| `source/skills/reward-shaper-integrate/SKILL.md` | 指导 agent 将工具接入其他 RL 项目的 Skill |
| `SHA256SUMS.txt` | 包内文件校验值（不含自身） |
| `PACKAGE-INFO.json` | 版本与分发内容说明 |

前端第三方软件许可见 `source/src/reward_shaper/static/THIRD_PARTY_NOTICES.txt`。包内没有虚拟环境、node_modules、本地 session、训练权重或真实实验录制。

## 4. 查看自己的数据

如果已经有 Reward-Shaper 格式的录制，可以把**整个 run 目录**复制到 `recordings/`，刷新网页。也可以直接指定数据目录：

```bash
python3 start.py --data "/path/to/my-recordings"
```

一个完整 run 通常包含：

```text
my-run/
  manifest.json
  config.json
  scene.json
  episodes.jsonl
  episodes/*.mcap
  profiles/              # 如有候选配置
  results/               # 如有离线计算结果
```

还应一起复制 run 使用的模型资源。仅发送 `.mcap` 可以检查单回合内容，但网页按 run 组织数据，且不同配置的结果文件不在 bag 内。向别人分享结果时，请发送整个 run。

**普通 ROS bag 或任意 MCAP 文件不能直接当作 Reward-Shaper bag 使用。** 需要项目 Adapter 映射时间、状态、动作、坐标、reward 输入等字段。仅有位置轨迹，也无法恢复所有依赖动作、历史状态或环境几何的奖励。

## 5. 接入自己的 RL 项目

项目侧负责录制/转换数据，以及计算依赖该项目的奖励；查看器只读取文件。两个仓库不必合并，也不必使用同一个 Python 环境。

在 RL 项目自己的环境中安装基础 SDK（不带 `[viewer]`）：

```bash
python -m pip install /path/to/Reward-Shaper-0.2.0-share/wheel/reward_shaper-0.2.0-py3-none-any.whl
```

让 agent 读取 [接入 Skill](source/skills/reward-shaper-integrate/SKILL.md)。可以直接给它以下任务：

> 阅读此分享包中的 source/skills/reward-shaper-integrate/SKILL.md。Reward-Shaper 源码根目录是此包的 source/，RL 项目根目录是我指定的项目目录。先确认 step/reward/reset 的字段和时序，再实现可关闭的录制器或离线转换器，输出标准 bag、reward 配置及计算结果。验证同配置逐项奖励一致性，并在独立查看器中打开。

关键约定：reward 对齐动作完成后的状态，记录 autoreset 前终点；区分原始分项与已经乘权重的贡献，避免重复乘权重或 dt；缺失输入明确标记不可用。

按用途继续阅读：

- [完整源码说明](source/README.md)
- [轨迹 v2 协议](source/docs/trajectory-v2.md)
- [RewardProfile 与 Evaluator 协议](source/docs/reward-profiles.md)
- [无仿真器的完整接入范例](source/examples/state_only.py)
- [GRAFT 接入经验与限制](source/docs/graft.md)：项目侧 Adapter 位于 GRAFT 仓库，不包含在本包中；该文档是参考，不能在没有 GRAFT 时直接运行其命令。

网页不会执行任意项目 Python 代码。修改 reward 配置后，需要先在对应项目环境中执行 `reward-shaper evaluate`，生成结果，再回到网页选择配置。

## 6. 重新生成示例与开发

首次启动完成后，可使用包内查看器环境生成一份新示例，避免覆盖原有数据：

```bash
# Linux / macOS
.viewer-venv/bin/python source/examples/state_only.py --output recordings/my-state-only

# Windows PowerShell
.viewer-venv/Scripts/python.exe source/examples/state_only.py --output recordings/my-state-only
```

开发流程见 `source/README.md`；源码构建前端需要 Node.js，日常查看不需要。请在 `source/` 中执行其开发命令。

当前回放依据记录状态重建场景，不恢复物理仿真，也不包含视频。固定轨迹上的候选 reward 变化用于奖励分析，不等于新策略的实际训练或评估成绩。
