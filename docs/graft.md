# GRAFT 接入与验证

GRAFT 是第二个实际项目 Adapter。Reward-Shaper 核心与网页不导入 GRAFT，也不识别其 reward 名称。项目侧实现位于 GRAFT 的 `RL-Selector/source/graft_selector/graft_selector/integrations/reward_shaper.py`。

[查看网页双配置比较示例](images/graft-profile-comparison.png)。

## 原生 recorder

在 GRAFT 的 Python 环境安装基础 SDK；路径由使用者指定：

```bash
python -m pip install -e "$REWARD_SHAPER_ROOT"
```

在环境初始化/reset 完成后挂载：

```python
from graft_selector.integrations.reward_shaper import GraftRecorder

recorder = GraftRecorder(env, output_directory, env_ids=[0])
try:
    # 使用项目原来的 Play / rollout 循环。
    run_existing_rollout()
finally:
    recorder.close()
```

NavigationEnv 在已经计算奖励、应用 goal-stop mask 后、autoreset 前调用可选 observer。`on_reset` 接收刚写入模拟器的初始状态，不等待 PhysX 后续刷新。未挂载 observer 时不加载 SDK、不做录制数据复制；close 后解除挂载。

录制元信息中的 `training_runtime` 指环境当前执行的奖励函数，不表示已恢复 checkpoint 的历史训练配置。

记录九项实际加权贡献以及完整的 `selector_reward` 输入、goal-stop mask、世界位姿/速度、选择的 candidate ID 和实际奖励系数。事件、环境终止与录制停止分开保存。

## 离线重算

```python
from graft_selector.integrations.reward_shaper import GraftRewardEvaluator, profile
from reward_shaper.rewards import evaluate, save_profile

p = profile("height-priority", {"height_coef": 0.2})
save_profile(run_directory, p)
evaluate(bag_path, p, GraftRewardEvaluator())
```

Evaluator 复用 GRAFT 的 `selector_reward`，并重放已记录的 goal-stop mask。支持改变 `height_coef`、`near_distance_coef` 和 `near_difference_coef`。

**smooth 与 danger_direction_penalty 是冻结的记录输入。** 当前 bag 不包含平滑奖励的全部物理采样窗口、危险方向计算所需的完整障碍几何，因此不接受修改这些内部公式/参数。身份与界面来源会保留这一限制。要扩展重算范围，应先扩充项目 recorder，而不是在通用查看器里猜测输入。

项目 CLI：

```bash
python RL-Selector/tools/reward_shaper_export.py evaluate run/episodes/episode.mcap candidate.json
```

## 导入历史 benchmark 轨迹

```bash
python RL-Selector/tools/reward_shaper_export.py import-trace \
  outputs/benchmark/isaac/acceptance-v1/graft__static-mixed-d1-s0 \
  --output "$REWARD_SHAPER_ROOT/recordings/graft/my-static-run"
```

Importer 读取 `trajectory.jsonl`、`scene.json` 和 `result.json`。该历史格式未保存训练 reward 输入，因此原始 reward 标为不可用，额外生成 `graft-trace` 与 `graft-clearance-priority` 两个**候选诊断配置**：接近目标、近障惩罚、速度代价。两个 rate 项按真实记录间隔积分；它们不冒充历史训练 reward。保留原始采样起始时间、源文件 SHA 和原始任务结果。

## 本次验收

| 数据 | 样本 | 结果 |
| --- | --- | --- |
| GRAFT 原生静态 geometry | 8 个决策步，9 项 reward | 同配置离线重算逐项最大误差 0 |
| GRAFT 原生动态 geometry | 8 个决策步，9 项 reward | 同配置离线重算逐项最大误差 0 |
| 关闭 recorder 后重置、继续 step | 两个场景 | 通过 |
| 修改高度系数 | 两个场景 | 独立结果，原始 bag 指纹不变 |
| 历史静态 / 动态 benchmark | 两条完整历史 trace | 标准 bag 导入、双诊断配置、网页查看 |
| 非空间状态示例 | 200 个 transition | 数组/标量状态查看与历史动作奖励计算 |

当前查看器数据目录：`recordings/graft/native_static`、`native_dynamic`、`historical_static`、`historical_dynamic`；无空间示例在 `recordings/state-only`。

GRAFT 原生验收脚本为 `RL-Selector/tools/validate_reward_shaper_live.py`，使用其原生 `play_runtime.main(run_check=...)` 启动实际仿真与策略推理。每场景只执行 8 个决策步，然后核验、卸载并继续 step。脚本须在 GRAFT 的 Isaac 环境中运行，传入常规 Play 参数；无需重新训练。

本地正式验收记录位于 GRAFT 的 `outputs/RL-Selector/20261118_reward_shaper_native_20261118/reward_shaper_validation.json`。这是接入与数值一致性的短时验收，不是策略性能评估。
