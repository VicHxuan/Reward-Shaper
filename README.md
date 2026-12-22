# Reward-Shaper

独立的离线轨迹与奖励分析工具。输入一条或多条 trajectory bag 和期望分析的 reward 配置，查看每步贡献、堆叠曲线与沿轨迹的奖励分布。项目 Adapter 负责产生数据和离线计算；查看器不依赖原项目、checkpoint、Torch 或 Isaac Sim。

![POKRION 实际录制回放：轨迹、逐步奖励与共享时间轴](docs/images/pokrion-replay.png)

## 本地启动

需要 Python 3.11+；源码构建需要 Node.js 20.19+（建议 22/24）。以下命令在本仓库根目录执行。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e '.[viewer]'
npm --prefix web ci
npm --prefix web run build
.venv/bin/reward-shaper demo --output recordings/demo
.venv/bin/reward-shaper serve recordings --port 18765
```

访问 **http://127.0.0.1:18765**。前端资源全部本地提供，不需要 CDN、账号或联网。`demo` 生成两组合成运动数据；再次运行请换输出目录，不覆盖历史录制。

选择 Run/Episode 后可播放、单步、拖动时间轴；点击曲线定位，拖选区间放大，双击复位。三维视图支持自由旋转、跟随、俯视。右侧切换 reward 与状态/动作，查看原值或累计 reward。第二回合可并排回放、叠加曲线，按回合起点对齐；短回合结束后停在末帧并标明结束，不补零。曲线选择、相机模式和倍率等布局设置保存在浏览器。

右侧默认在逐项曲线上方显示 **Reward 堆叠面积图**：各分项按正、负值分别向零线上、下堆叠，深色虚线表示可见分项之和，Total 不重复参与堆叠。图例数值跟随当前回放步，点击图例可同步筛选分项曲线；“累计”切换为累计贡献，“堆叠”可收起面积图。比较模式可切换 A/B 回合，时间轴与缩放范围保持同步。若终止奖励的尖峰压缩了其他分项，可拖选局部时间范围，或点击图例暂时隐藏该项。[查看堆叠图效果](docs/images/stacked-rewards.png)。

初始帧没有动作奖励，显示 `—`；每步 reward 对应动作完成后的终点。模型倍率只改变显示尺寸。当前按记录状态重建画面，不恢复物理仿真，也不录视频。

## 轨迹 + 奖励配置

0.2 将不可变的 **TrajectoryBag**、独立 **RewardProfile** 和派生 **RewardResult** 分开。同一条轨迹可以查看原始 reward，也可以切换离线计算的候选配置。支持 JSON/YAML 配置、recorded/reweight/evaluate 模式和逐项混合来源；结果缓存按轨迹、计算配置及实现指纹区分。

```bash
# 在奖励计算所属项目的 Python 环境执行。
reward-shaper check-profile run/episodes/episode.mcap rewards.yaml --evaluator my_project.adapter:Evaluator
reward-shaper evaluate run/episodes/episode.mcap rewards.yaml --evaluator my_project.adapter:Evaluator
# 在独立的查看器环境执行。
reward-shaper serve run
```

网页顶部选择 A 奖励配置，点击“比较同一轨迹”后选择 B 配置；曲线、数值与时间轴同步。三维轨迹可按某个奖励项或 Total 着色，A/B 使用共同色标，点击轨迹定位 step。无空间场景时显示状态序列；缺失项显示原因、覆盖率与已知小计，不把缺失当成零。配置切换保留时间位置；URL 可分享当前回合、配置和光标位置。

无仿真器参考示例：

```bash
.venv/bin/python examples/state_only.py --output recordings/state-only
```

接入从 [Skill](skills/reward-shaper-integrate/SKILL.md) 开始；实际协议见 [轨迹 v2](docs/trajectory-v2.md) 和 [RewardProfile / Evaluator](docs/reward-profiles.md)。[GRAFT 接入与验收](docs/graft.md)提供真实项目范例。[独立架构方案](docs/independent-architecture.md)记录模块职责。

## 兼容已有录制 SDK

模拟器环境只安装基础 SDK，不安装查看器依赖：

```bash
# 在模拟器自己的 Python 环境执行；路径由使用者提供。
python -m pip install -e "$REWARD_SHAPER_ROOT"
```

```python
from reward_shaper import RunRecorder

scene = {"entities": [{"id": "robot", "shape": "box", "size": [1, 1, 1]}]}
def pose(x):
    return {"robot": {"position": [x, 0, 1], "orientation": [1, 0, 0, 0]}}

with RunRecorder("recordings/example", scene=scene,
                 rewards={"progress": {"unit": "reward"}},
                 metadata={"source": "my-project"}) as run:
    episode = run.start_episode("env0_ep0", env_id=0, entities=pose(0))
    # 实际项目：使用已计算的 reward 和 reset 之前的终点状态。
    episode.append(t_ns=20_000_000, entities=pose(0.1),
                   rewards={"progress": 0.1}, total_reward=0.1,
                   actions={"forward": 0.5}, terminated=True)
    episode.finish(reason="finished")
```

坐标约定：右手系、Z 向上、米、WXYZ 单位四元数。Adapter 完成坐标转换，读取已算好的 reward；不能为录制再次调用有历史状态的奖励函数。环境槽位独立分配 episode ID。中断或预算耗尽标为 incomplete，不伪装成成功或超时。

POKRION 命令、批量录制和卸载说明见 [POKRION 接入](docs/pokrion.md)。数据协议见 [recording-format.md](docs/recording-format.md)。

`RunRecorder` 保留 v1 行为；新项目使用 `TrajectoryRecorder` 可记录数组状态、无场景数据，并分别表达环境结束、任务结果与录制停止。旧 bag 直接兼容，无需转换。

POKRION Play 可在准备阶段开启 **Save data** 保存轨迹与奖励；`utils/play.py --benchmark`
默认执行静态、S、圆形、跑道、直线、8 字各两回合，生成可直接加载的测试数据。
Play 奖励优先采用匹配的训练配置，否则使用当前本地配置，并记录来源。

## 批量与文件工具

```bash
reward-shaper batch my-plan.json --output recordings/experiment
reward-shaper inspect recordings/example/episodes/env0_ep0.mcap
reward-shaper reindex recordings/example
reward-shaper export-csv recordings/example/episodes/env0_ep0.mcap result.csv
```

任务清单采用显式命令数组，见 [示例](examples/batch.json)。`cwd` 相对于清单，`{output}` 替换为 job 的新目录，不执行 shell 展开。任务串行运行，完成的相同清单任务可以跳过；失败输出不自动删除或覆盖。每组保存独立日志和状态。

run 目录包含 `manifest.json`、`config.json`、`scene.json`、`episodes.jsonl` 及每回合一个 MCAP。MCAP 内嵌场景、信号和配置定义，能够单独检查；查看器以 run 目录为组织单位。模型资源使用相对于 run 的自包含 `.glb` 文件，缺失时显示基础几何体。

录制、环境、缓存、构建与测试产物不进入 Git。接入方应筛选配置，不记录凭据或不必要的私人路径。

## 开发与打包

```bash
.venv/bin/python -m pip install -e '.[viewer,dev]'
env -u PYTHONPATH -u PYTHONHOME PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 .venv/bin/python -m pytest -q
npm --prefix web run build
# 先启动 demo 所在的本地查看器。
cd web
npx playwright install chromium
REWARD_SHAPER_URL=http://127.0.0.1:18765 npm test
cd ..
.venv/bin/python -m build --wheel
```

先构建前端再打 wheel，构建脚本同时收集随包分发的第三方许可。安装 wheel 的 `[viewer]` extra 后无需 Node.js 即可运行查看器。基础 SDK 仅依赖 MCAP 与安全 YAML 解析，不加载 UI 或仿真器。

`recording` 负责追加写入，`reading` 验证与还原，`catalog` 维护目录视图，`server` 提供 loopback 查看与可恢复删除服务，`web` 维护统一播放时间。当前按需读取一个完整回合，最多缓存四个；绘图降采样保留区间极值，数值检查器读取原始数据。超长单回合、视频、多频传感器独立流是后续扩展。

本轮独立化的结果与验证范围见 [0.2 验收报告](docs/validation-v02.md)。

## 终点检查与数据管理

中间视窗下方的“终点速度”展示最后记录时刻的速度大小与世界 XYZ 单位方向。“查看末帧与方向”同步跳转时间轴并拉近终点；实体按数据声明的颜色显示，箭头按同一比例表示速度，静止目标没有方向箭头。默认优先读取已记录速度；旧 bag 缺失时明确标注末两帧差分估计。`scene.entities[].velocity_signals` 可指定对应 XYZ 信号名，供其他项目接入。

“删除当前 bag”移除所选回合，“删除整组录制”移除全部回合和配套文件。确认后移入录制根目录的 `.trash/<id>/`，目录列表不再显示；录制中的 run 不允许删除。回收目录的 `recovery.json` 保存原路径、关联 results 路径与单回合索引项：停止录制后，可把 bag 和关联 results 分别移回原路径，再执行 `reward-shaper reindex <run目录>` 恢复索引；整组恢复则移回原目录。回收目录不会自动清空。以某个 run 本身作为查看器根目录时，整组删除需改用其父目录启动服务。

视觉规范和方案选择见 [DESIGN.md](DESIGN.md)。POKRION 的 Play 与六模态基准默认在 2.0 m 近距暂停；交互 Play 准备阶段通过 **Stop range (m)** 调整。旧录制保留原阈值，不会追溯修改。
