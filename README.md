# Reward-Shaper

沿一条离线物理轨迹检查奖励、回报和优势估计。只要给出 **XYZ 与时间** 就能回放。提供奖励分项后，可以逐步调权并比较不同配置。再提供 Critic 估计与环境边界，就能选定任意连续的 step 区间分析 GAE。

![在合成绕桩轨迹上查看第 529 步的 GAE、价值与折扣回报](docs/images/rollout-lab.png)

## 先看一个可复现的例子

分享包用户直接运行 `python start.py`，详见 [分享包说明](share/README.md)。从源码运行需要 Python 3.11+ 和 Node.js，推荐在项目根目录使用独立环境。

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e '.[viewer,numpy,dev]'
npm --prefix web ci
npm --prefix web run build
reward-shaper demo --output recordings/rollout-demo --episodes 3 --steps 600
reward-shaper serve recordings --port 18765
```

打开 [本地查看器](http://127.0.0.1:18765)。`demo` 使用新目录，已有录制可直接运行 `serve`。首次下载依赖需要联网，之后可在本地离线回放，查看器无需训练框架和仿真器。

1. 选择 **Baseline · 合成示例** 的 `episode_000`，在右侧 **Rollout** 输入起始 40、结束 88，点击「定位起点」。这是 49 个转移，首个样本在 0.820 秒。
2. 选择「轨迹着色 → Rollout → GAE」。拖动时间轴、点击轨迹或曲线，观察当前步的 Reward、Value、TD error、GAE 和 Value target。展开「GAE 贡献热力图」查看后续误差对当前步的影响。
3. 修改结束步，对比「选区重算」和「原始范围」。前者在末步停止递推，允许控制末步 bootstrap。后者优先显示记录的优势，或者按录制参数在完整上下文里重算后裁剪。网址保留录制、结果、时间、选区和分析参数。未保存的草稿只在当前页面有效。
4. 选择 **Smooth motion · 合成示例**，分别看 `task` 与 `control` 两个 Critic，再查看融合结果。两组都含成功、失败、超时三种合成记录，每条 600 步、采样周期 20 ms。
5. 点击「比较同一轨迹」，进入「调权」，把 A 的 `energy` 倍率改为 2。B 保留原始配置。查看差值、另存新配置，再到「统计」比较各类任务结果。选择「应用到本组所有回合」后可对整组样本计算。

## 接入自己的项目

[系统结构](docs/independent-architecture.md)说明数据接入、录制、计算和展示各自的职责。

| 手头已有的内容 | 建议入口 |
| --- | --- |
| CSV、NPY、NPZ 或字典数组 | [声明列映射](docs/dataset.md)，用 `reward-shaper import` 或 `import_arrays` |
| Python 中的一个或多个回合 | `Dataset`、`create_episode`、`add_trajectory`、`add_rollout` |
| 需要在环境 step 后立即记录 | [TrajectoryRecorder 与 MCAP v2](docs/trajectory-v2.md)，每个环境槽位独立开回合 |
| 姿态、速度、几何障碍、模型或点云 | [场景定义](docs/scene.md) |
| 训练产生的奖励、价值、掩码与多头信息 | [Rollout 数学和数据要求](docs/rollout.md) |
| 一份奖励清单，或依赖历史状态的奖励函数 | [RewardProfile 与计算器](docs/reward-profiles.md) |
| 让 Agent 在另一个 RL 仓库实现采集和验证 | [reward-shaper-integrate Skill](skills/reward-shaper-integrate/SKILL.md) |

### 从数组写一条轨迹

```python
from reward_shaper import Dataset

data = Dataset("recordings/my_run", label="移动平台")
ep = data.create_episode("trial_1")
ep.add_trajectory(
    "base", dt=0.1,
    position=[[0, 0, 0], [0.1, 0, 0], [0.2, 0.05, 0], [0.3, 0.1, 0]],
)

# 以下两步可选。分项是实际计入的贡献，长度等于转移数。
ep.add_reward_terms({"progress": [1.1, 2.2, 3.3], "effort": [-0.1, -0.2, -0.3]})
ep.add_rollout(
    value=[1, 2, 4, 10], gamma=0.9, gae_lambda=0.5,
    terminated=[False, False, True], truncated=[False, False, False],
)
data.save()
```

三个转移对应四个状态。帧 0 只有初始状态，step 0 的奖励显示在帧 1，Value 对应动作前的状态。这个例子中 step 0 的全段 GAE 为 **3.2175**，若只选 step 0 至 1 并允许尾值，结果为 **3.42**。只保留 `add_trajectory` 也可保存和回放。

### 从文件导入

```bash
reward-shaper import trajectory.csv --output recordings/csv-run
reward-shaper import positions.npy --dt 0.02 --output recordings/numpy-run
reward-shaper import rollout.npz --mapping fields.yaml --output recordings/mapped-run
```

默认识别 CSV 的 `time,x,y,z` 和 NPZ 的 `time,position`。NPY/NPZ 需要安装 `numpy` 扩展。没有时间列时提供采样周期。自定义映射处理源字段命名、单位、坐标、欧拉角顺序、动作奖励对齐和 Critic 分组。不同采样频率先由项目对齐。汇总的 TensorBoard 指标不能还原逐步的奖励或价值。

## 数据约定与边界

- **物理实体**共享一条状态时间轴。位置必填，可附 WXYZ 或 XYZW 四元数、欧拉角、旋转矩阵、速度、加速度及额外通道。标准坐标为右手 Z 向上、米制。无姿态时显示无朝向的点或球。速度缺失时标明差分估计。
- **场景**可为空。障碍物可用几何体、GLB 或带 `role="obstacle"` 的动态轨迹。XYZ、PCD、PLY 点云需事先配准到静态场景。旧的纯状态数据仍支持曲线查看。
- **RL 数据**按转移组织。请在自动重置前记录真实后继状态。跨 reset 拆成独立回合。缺少 Value 或边界时不补零。默认选区分析在缺少训练参数时取 γ=0.99、λ=0.95，可在界面修改。只记录奖励时可查看无尾值的折扣回报。
- **奖励清单**与 MCAP 分开保存。网页可载入 JSON，或在「调权」中导出、保存新版本。倍率作用于已记录的加权分项，适用于加法汇总。自定义公式使用显式的项目计算器。候选 GAE 沿用原 Critic，反映固定轨迹上的估计，评估训练后策略需另行采样。
- **统计**按原始 `task_outcome` 分组。停止原因、任务结果、环境终止和截断分别保存。未完成回合及没有匹配结果的回合列出并排除，缺失分项不进入该项的均值。
- **项目边界**由项目侧适配器负责选择字段、读取仿真器或日志、解释奖励及训练参数。通用层只使用文件协议。旧版命名和几何映射隔离在兼容模块中。已有 v1/v2 录制无需迁移。

## 文件管理

```bash
reward-shaper inspect recordings/my_run/episodes/trial_1.mcap
reward-shaper export-csv recordings/my_run/episodes/trial_1.mcap steps.csv
reward-shaper reindex recordings/my_run
```

分享数据时复制完整 run 目录，包括 `episodes`、索引以及可选的 `assets`、`profiles`、`results`。MCAP 下载只含原始录制。页面顶部导出当前奖励配置的逐步贡献，Rollout 内导出所选区间的分析数据。查看器按回合加载，点云文件按需读取。

删除需确认，仅对已关闭的录制开放。回收目录为数据根目录的 `.trash/<id>/`。恢复单条时按 `recovery.json` 将 MCAP 和相关结果移回原路径，再执行 `reward-shaper reindex <run>`。整组恢复直接移回记录的原路径。

## 测试与发布

```bash
python -m pytest -q
npm --prefix web run build
python scripts/check_viewer.py
python -m build --wheel
python scripts/package_share.py
```

浏览器测试需要 Playwright Chromium，可在 `web` 目录执行 `npx playwright install chromium`。测试脚本使用临时目录，真实项目兼容测试在没有对应样本时跳过。分享包包含源码、预构建 wheel、演示数据与接入 Skill，保存在 `dist/`。历史接入说明与验收记录在 [docs](docs/)。
