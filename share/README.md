# Reward-Shaper 0.5.0

Reward-Shaper 用来回放离线轨迹，查看每步奖励，并分析后续几步的奖励怎样影响当前动作的优势估计。可以先打开包里的合成案例，再导入自己的 CSV。只提供 XYZ 和时间就能查看轨迹，有更多训练数据时再启用相应分析。

![Rollout 工作区中，三维轨迹与选区内每步的奖励、价值和优势估计同步显示](source/docs/images/rollout-lab.png)

## 打开网页

需要 Python 3.11 或更新版本。完整解压 ZIP，在与 `start.py` 同级的目录打开终端。**首次启动需要联网下载 Python 依赖**。网页已经构建好，查看示例无需 Node.js、GPU 或训练框架。

**Linux / macOS**

```bash
python3 start.py
```

**Windows PowerShell**

```powershell
py -3 start.py
```

脚本会在解压目录创建独立的 `.viewer-venv` 并安装查看器。出现启动提示后，浏览器打开 [本地查看器](http://127.0.0.1:18765)。保持终端运行，按 `Ctrl+C` 停止。再次启动沿用同一条命令，查看本地数据可以离线进行。

- 端口被占用时加 `--port 18766`，访问 [备用端口](http://127.0.0.1:18766)。
- 首次安装中断时重新运行即可。使用 `--reinstall` 可重新执行依赖安装。若 Linux 提示缺少 `venv` 或 `ensurepip`，请先安装与当前 Python 匹配的 venv 支持。
- 解压目录需要可写。脚本的 `--data` 参数可指定已有录制目录，例如 `python3 start.py --data "/path/to/recordings"`。

## 用示例看懂一次决策

选择 **Baseline · 合成示例** 的 `episode_000`。移动物体将绕过三根立柱，接近橙色参考点。两侧的点云和所有运动、奖励、价值估计均为合成数据。

1. **定位一笔奖励。** 播放、拖动时间轴或点击轨迹上的线段。打开「Reward」，在正负堆叠面积图中观察前进收益与能耗、平滑性代价。切换轨迹着色项，看代价集中在哪些弯道。初始帧没有动作奖励，显示「—」。
2. **查看后续影响。** 打开「Rollout」，将起始 step 设为 40、结束设为 79。区间包含两端，共 40 步。点击「定位起点」，切换折扣回报、TD 误差和 GAE 曲线。展开「GAE 贡献热力图」，查看后续各步对当前优势的贡献。可以导出选区 CSV。
3. **比较两种范围。** 「选区重算」在选区末步停止优势递推，可以选择是否纳入末步的后继价值。「原始范围」优先读录制的优势，选区只裁剪显示。试着改变结束步，对比同一早期 step 的读数。
4. **检查多头 Critic。** 切换到 **Smooth motion · 合成示例**。在「Rollout」中选择 `task` 查看进度和结果奖励，选择 `control` 查看能耗和平滑性，再切回加权融合。两组的 γ 为 0.99，λ 为 0.95。
5. **对比成功和失败。** `episode_000` 完成任务，`episode_001` 偏离终点。「统计」按原始任务结果分组，每个回合先累加分项，再计算组内均值。示例每类仅有一个回合，适合核对计算过程。

### 在同一条轨迹上换奖励

在 Baseline 的「调权」里把 Energy 的倍率从 1 改成 2。若某步的原始已加权能耗是 −0.01，预览值就是 −0.02。使用新的配置 ID 如 `energy_x2` 另存，点击「比较同一轨迹」，让 A 与 B 分别选择新配置和原始记录。可勾选「应用到本组所有回合」以便做分组统计。

也可以打开 **Pendulum · state only** 的 `swing`。这个例子没有三维数据，用「状态 / 动作」看曲线。A、B 分别选择「动作变化权重 0.1」和「动作变化权重 1.0」，即可比较带历史动作依赖的两份预计算结果。

原始 bag 保留不变。候选配置沿用同一条轨迹，计算 GAE 时仍使用录制的 Critic。要判断改权后的策略表现，需要重新采样。网页删除录制时会先确认，再移入数据根目录下的 `.trash`。

## 导入自己的轨迹

### 从 CSV 开始

将下面内容保存为解压目录下的 `trace.csv`。时间单位为秒，位置为米。只保留前四列也能查看轨迹。

```csv
time,x,y,z,reward.progress,reward.energy,value,terminated,truncated
0.00,0,0,1,,,1.0,,
0.10,0.1,0,1,1.0,-0.1,1.5,0,0
0.20,0.2,0.1,1,2.0,-0.2,0.0,1,0
```

首次启动完成后，另开终端运行以下命令。输出目录需为新目录。

**Linux / macOS**

```bash
.viewer-venv/bin/python -m reward_shaper.cli import trace.csv --output recordings/my-trial
```

**Windows PowerShell**

```powershell
.\.viewer-venv\Scripts\python.exe -m reward_shaper.cli import trace.csv --output recordings/my-trial
```

刷新网页并选择 `my-trial`。三行状态对应两个动作步，首行没有奖励。step 0 和 1 对应的总奖励为 0.9 和 1.8。全选两步，使用默认 γ、λ 及未归一化的「选区重算」，step 0 的 GAE 应为 **1.66715**。

列名不一致时使用 `--mapping mapping.yaml`，只有固定采样周期时可用 `--dt 0.02` 指定秒数。NPY 和 NPZ 导入额外需要 NumPy。完整映射、可选姿态和多实体接入见 [Dataset 与字段映射](source/docs/dataset.md)。

### 确认需要采集哪些数据

| 想查看的内容 | 项目需要提供的数据 |
| --- | --- |
| 轨迹、朝向、速度 | 至少两个 XYZ 和时间。姿态可选四元数、欧拉角或旋转矩阵。速度可选，界面区分记录值和差分估计 |
| 障碍物和地图 | 可选静态几何、运动实体或已配准的 XYZ、PCD、PLY 点云 |
| 奖励分布与折扣回报 | 每次转移的总奖励或已加权分项。仅总奖励时无法拆出各项 |
| 重算 GAE | 每步奖励、当前和后继 Value、终止与截断标记或成对掩码。复核训练值时还需实际 γ、λ 与相同的采样边界 |
| 复算项目特有的奖励 | 公式依赖的原始输入、历史状态、参数和项目计算器 |

已有 Reward-Shaper 录制时，把**整个 run 目录**复制到 `recordings/`，保留清单、回合索引、`episodes/` 及可选的 `assets/`、`profiles/`、`results/`。其他格式的 bag 需要先按原项目消息和时序做字段转换。只有位置或训练均值时，无法恢复缺失的逐步训练奖励。

## 接入自己的训练项目

可在项目 Python 环境单独安装基础 SDK，用数组导出或逐步录制。以下命令从解压目录执行。

```bash
python -m pip install ./wheel/reward_shaper-0.5.0-py3-none-any.whl
```

把下面这段任务交给能读取两个目录的代码助手，并提供训练项目路径。

> 请阅读分享包中的 source/skills/reward-shaper-integrate/SKILL.md。以 source/ 为 Reward-Shaper 源码目录，检查目标项目 step、reward、reset 和 Critic 输出的字段与时间关系。优先转换已有离线数据，必要时加入可关闭的采集器。导出一条可在独立查看器中打开的轨迹，按可用数据逐步核对原奖励和 GAE，列出任何无法复原的量，并提供可重复执行的命令。

网页的倍率预览适用于分项求和的奖励。若改的是依赖项目代码的参数，默认启动方式只将配置写入 `profiles/`。在已安装适配器的项目环境运行 `reward-shaper evaluate` 后刷新网页。若需要从网页触发计算，可在安装好查看器和可信项目适配器的环境使用 `reward-shaper serve recordings --evaluator my_adapter:Evaluator`，将工厂名替换为实际值。此模式会在本地子进程执行该项目代码。

## 文件与进一步阅读

| 文件 | 用途 |
| --- | --- |
| `start.py`、`wheel/` | 安装与运行已构建的本地查看器 |
| `recordings/spatial-demo/`、`recordings/state-only/` | 合成三维轨迹、无空间状态示例和已计算配置 |
| [源码说明](source/README.md) | Python SDK、前端、测试及开发命令 |
| [三维场景](source/docs/scene.md) · [Rollout 与 GAE](source/docs/rollout.md) | 坐标、场景资源、计算公式和可核对的算例 |
| [奖励配置协议](source/docs/reward-profiles.md) · [无仿真器范例](source/examples/state_only.py) | 项目计算器和历史动作依赖 |
| [接入 Skill](source/skills/reward-shaper-integrate/SKILL.md) | 面向代码助手的项目接入流程 |
| `PACKAGE-INFO.json`、`SHA256SUMS.txt` | 版本信息与文件校验值 |
| [第三方许可](source/src/reward_shaper/static/THIRD_PARTY_NOTICES.txt) | 预构建前端依赖声明 |

包内仅含合成录制，不含训练权重、真实实验数据或 Python 解释器。回放依据记录样本重建场景，无需运行原始仿真器。
