# POKRION 接入

现有 `learning/ppo/train.py` 增加 `--record-policy`：冻结 Actor，运行真实训练任务、
逐步奖励和首次终止规则，不执行 PPO 更新。公共冻结评估和交互 Play 保持原语义。

## Play 保存与六模态基准

在 POKRION 环境安装本仓库基础 SDK 后，Play 准备阶段可选择 **Save data: ON**，
按 Start 开始记录，近距停止保存完整回合；手动 Reset 或关闭保留已录制部分。
也可通过 `--record-output` 默认开启并指定新目录：

```bash
python utils/play.py --checkpoint path/to/agent.pt \
  --record-output "$REWARD_SHAPER_ROOT/recordings/my-play"
python utils/play.py --checkpoint path/to/agent.pt --benchmark \
  --record-output "$REWARD_SHAPER_ROOT/recordings/my-baseline"
```

`--benchmark` 固定执行静态、S、圆形、跑道、直线、8 字，各两回合；仅提供权重也可运行，
默认保存到 POKRION 的 `outputs/play/`。暂停距离默认 2.0 m，可加 `--stop-distance 1.0` 修改，实际值随录制保存。
动态速度默认 20 m/s，可加 `--target-speed 40` 修改；设为 0 时全部模态静止，静态模态在任何档位都静止。
使用本地基准轨迹和 Play 条件，`benchmark.json`
记录配额、配置身份与结局，供后续重复测试。此入口不替代训练或公共冻结评估。

Play 录制优先使用邻近完整配置中与 checkpoint 指纹一致的训练 reward，否则回退到
当前本地 `config/ppo/pokrion_speed_drone.yaml`；`--reward-config` 可显式指定。
MCAP 内保存完整奖励配置及 training/local_fallback 来源。奖励由现有 PPO 实现旁路计算，
不修改 Play 的动作、暂停和 Reset；首次任务终止后的样本以 `reward_post_terminal` 标记，
继续飞行的累计奖励不是训练 episode return。普通 Play 读取旧交通元数据失败时可显式用
`--use-local-traffic`，固定基准则始终明确覆盖为六模态本地轨迹。

## 严格训练任务录制

设置 `REWARD_SHAPER_ROOT` 为本仓库位置。以下命令在 POKRION 根目录执行：

```bash
env -u PYTHONPATH -u PYTHONHOME .conda/pokrion-isaaclab-2.3.2/bin/python \
  -m pip install -e "$REWARD_SHAPER_ROOT"

env -u PYTHONPATH -u PYTHONHOME .conda/pokrion-isaaclab-2.3.2/bin/python \
  learning/ppo/train.py \
  --record-policy path/to/agent.pt \
  --config path/to/training-config.yaml \
  --record-output "$REWARD_SHAPER_ROOT/recordings/my-experiment/run-a" \
  --num-envs 16 --record-envs 0 1 2 3 \
  --record-episodes 8 --seed 42 --run-name run-a
```

任务 YAML 必须与权重的任务指纹一致，不猜测邻近 YAML。控制、空气、执行域随机化、
传感器来自严格校验的 checkpoint 推理元数据。环境数改变时固定场景组的整数配额
可能改变；录制记录实际环境数与种子，不宣称精确复现原训练场景。

`--record-envs` 默认全部槽位；`--record-episodes` 为所选槽位合计回合数。
开始时按槽位分配，结束后继续分配直到配额用尽；未选槽位照常运行。
`--record-max-steps` 可限制 vector steps，尚未结束的回合标为 incomplete。
这一入口只使用指纹匹配的真实训练奖励，不使用 Play 的本地奖励回退规则。

## 安装与卸载的影响

- 环境仅提供可选 `transition_observer`：reward 后/reset 前通知 `on_step`，
  indexed reset 写入新位姿后通知 `on_reset`。环境本身不导入 SDK。
- `utils/reward_shaper_adapter.py` 仅在显式入口加载 SDK，转换实体、信号、reward、
  动作和终止事件，不再次调用奖励/观测方法或随机采样。
- 记录车辆/目标 COM 位姿、目标倍率、raw CTBR、分项 reward、速度、角速度、
  电机推力、控制记忆。显示模型是几何代理，不是 DS 光学或碰撞几何。
- 关闭录制只有空观察者检查，没有 GPU→CPU 拷贝或写盘；不改变 Actor24/Critic165、
  checkpoint 契约或训练奖励。

在 POKRION 环境执行 `python -m pip uninstall reward-shaper` 即可卸载。
正常训练/Play/evaluate 无需此包；再次录制时重新安装基础 SDK。
查看器在自身环境运行，不将其前后端依赖装入 Isaac 环境。

## 多组离线录制

任务清单内每个 checkpoint/config 对应一个 job，`cwd` 相对于清单：

```json
{
  "jobs": [{
    "name": "experiment-a",
    "cwd": "../your-pokrion-checkout",
    "command": [
      "env", "-u", "PYTHONPATH", "-u", "PYTHONHOME",
      ".conda/pokrion-isaaclab-2.3.2/bin/python", "learning/ppo/train.py",
      "--record-policy", "path/to/agent.pt", "--config", "path/to/config.yaml",
      "--record-output", "{output}", "--num-envs", "16", "--record-episodes", "8"
    ]
  }]
}
```

执行 `reward-shaper batch plan.json --output recordings/experiment`，再用
`reward-shaper serve recordings` 打开全部组。目录保存实际配置及权重哈希，
比较时确认任务、采样条件与运行语义一致。
