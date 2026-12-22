---
name: reward-shaper-integrate
description: 把其他强化学习项目、离线轨迹或训练采样接入 Reward-Shaper。用于映射时序和场景、导出可回放的 bag、接入项目奖励计算器，或核对记录与网页中的奖励和 GAE。
---

# 接入 Reward-Shaper

从用户指定的原项目和 Reward-Shaper 版本出发。接入逻辑放在原项目或独立适配包内。将已有文件转成通用格式通常就能独立查看，不必修改训练入口。若用户只要方案，交付字段映射、采集点和可验证的预期结果。

本文的相对路径以 Reward-Shaper 源码根目录为准，分享包中为 `source/`。先核对当前环境的 `reward-shaper --help` 和源码公开接口。下文对应 0.5.0。

## 1. 从真实数据流建立映射

沿项目的环境 step、奖励计算、reset 和 rollout 缓冲区跟踪一段真实样本。列出源字段、目标字段、形状、单位与坐标系、采样时刻和配置来源。区分策略决策步、物理子步和日志汇总窗口。仅有训练曲线或按周期求均值的日志时，标出缺失的逐步输入，避免把均值复制到每一帧。

- 一条连续回合的 T 次转移对应 T+1 个状态。初始帧没有动作奖励。step k 的动作、奖励和 `V(s_k)` 放在终点帧 k+1，后继价值来自 reset 前的 `s_{k+1}`。向量环境按槽位分别追踪回合，reset 后另起 ID。
- 保留已应用权重、dt、裁剪、归一化和掩码的顺序，核对环境 total 和优化器实际使用的奖励。记录使用的配置、版本与任何回退原因。缺少训练配置时明确标注替代配置来源。
- 分开记录 `terminated`、`truncated`、任务标签 `task_outcome`、事件和录制停止原因。统计按末帧原始任务标签分组，勿从采集停止原因推断成败。
- 找出奖励依赖的上一动作、计时器、初始状态、随机量或子步事件。逐项区分已经记录、可精确重算、仅能估计和缺失输入。缺失值保留为空。

## 2. 按输入选择最小接入方式

| 输入 | 实现 |
| --- | --- |
| 一条 CSV、NPY 或 NPZ | 用 `reward-shaper import trace.csv --mapping mapping.yaml --output recordings/trial`，或调用 `import_file`。逐个核对时间列和转移对齐方向 |
| 字段字典、多实体或多回合数组 | 用 `import_arrays` 或 `Dataset`。调用 `create_episode`、`add_trajectory`，按需加入 `add_reward_terms` 和 `add_rollout`，最后 `save` 到新目录 |
| 逐步采集、无 XYZ 的状态序列 | 用 `TrajectoryRecorder` 写 v2。省略场景可直接记录数值状态。读取已完成的在线计算结果，在缓冲区复用前复制可变数据。采集开关关闭时原训练入口仍可独立运行 |

字段示例见 `docs/dataset.md`，底层接口见 `docs/trajectory-v2.md` 和 `examples/state_only.py`。任意外部 MCAP 先按其消息定义提取数据。不同采样率的信号先按项目语义对齐，不在 reset 两侧插值。CSV 转移列若与状态等长，`alignment: end` 略过首行，`alignment: start` 略过末行。单列连续 Value 保留全长。

有空间数据时，最小输入为位置 XYZ 和单调时间戳或采样周期。按 `docs/scene.md` 核对源轴、长度单位、姿态顺序和向量参考系。目标为右手 Z 向上、米制、机体到世界的 WXYZ。姿态和速度可省略。低层录制缺姿态时在实体声明 `orientation_available: false`。按需添加静态障碍、已配准点云或 `role="obstacle"` 的运动实体。外部资源随 run 的 `assets/` 交付。

## 3. 只在需要分析 Rollout 时接入估计量

按 `docs/rollout.md` 核对实际训练语义。采集逐步 reward、Value、后继 Value、γ、λ 和边界。可附原始优势、log probability、entropy。只有 reward 时可看折扣回报，不补造 Value。

- Dataset 接受 T+1 个 `value`，或分别传 T 个 `value` 和 `next_value`。同时传 `terminated` 与 `truncated`，或成对提供 `bootstrap_mask` 与 `trace_mask`。低层录制将超参和 `boundaries_known` 放入 episode 的 `metadata.rollout`，逐步估计放入 `append(rl=...)`。边界未知时显式标 false。
- 真终止一般停用 bootstrap，超时截断通常保留真实末状态价值，两者都停止优势递推。以原训练掩码为准，检查超时补偿是否已加进 reward，避免重复加尾值。
- 多头使用 `value_heads` 指定每头的稳定奖励项 ID、融合权重和可选独立 γ、λ。单头或各子头 `advantage` 保存未归一化 GAE。多头顶层可存实际融合优势，并注明归一化顺序。选区内归一化不能恢复原始训练批次统计。

## 4. 需要调整奖励时再增加配置或计算器

阅读 `docs/reward-profiles.md`。原始轨迹保持不变，修订配置使用新 ID。区分以下四种计算语义。

- `recorded` 读取已加权的原始贡献。
- `scale` 对这些贡献乘倍率，适用于分项相加的原始奖励。网页「调权」用此方式实时预览，倍率 1 保持原值。
- `reweight` 从原始标量重新赋权。仅当映射确实线性、原权重非零且没有不可逆处理时才可反推原始量。
- `evaluate` 由项目提供 `describe()` 和 `evaluate_episode(trajectory, profile)`。声明输入与实现指纹、输出是原始项还是已加权项。按完整回合从初始历史顺序计算，隔离不同回合的状态，不推进在线环境或其随机数。自定义非加和聚合要记录真实 total 和版本，不能用已知项小计替代。

在已安装可信适配包的项目环境执行下列命令，将路径和工厂换成项目实际值。没有 evaluate 项时省略工厂参数。

```bash
reward-shaper check-profile recordings/trial/episodes/episode.mcap candidate.yaml --evaluator my_adapter:Evaluator
reward-shaper evaluate recordings/trial/episodes/episode.mcap candidate.yaml --evaluator my_adapter:Evaluator
reward-shaper serve recordings
```

默认查看器对依赖项目计算器的参数修改只保存配置。可在项目环境运行 evaluate 后刷新。若用户选择在网页触发项目计算，仅通过 `reward-shaper serve recordings --evaluator my_adapter:Evaluator` 显式注册可信工厂。服务使用同一 Python 环境的子进程计算，不能从外部配置或 bag 动态加载代码。

## 5. 验证接入并交付

按实际接入范围选择检查项。

1. 用 `reward-shaper inspect` 和 `read_episode` 回读。比较首帧、任意中间步、末帧及重置前后的源记录，确认方向、时钟和各环境历史独立。
2. 以相同配置逐步比较奖励分项与 total，报告容差、最大误差、首个分歧和不可用项。若改权，验证原 bag 未变。检查关闭录制时原项目行为与依赖保持不变。
3. 用两三步独立计算 `δ = r + γ b V_next − V` 和 `A = δ + γ λ c A_next`，覆盖实际存在的终止或截断。网页「选区重算」在区间末步停止递推，「原始范围」只裁剪结果。候选奖励仍沿用原 Critic。
4. 用独立查看器打开完整 run，核对时间轴、曲线、场景资源和相应的配置或 Rollout。交付映射、适配代码、导出与查看命令、样例路径及验证结果。标注估计值和缺失数据对结论的影响。
