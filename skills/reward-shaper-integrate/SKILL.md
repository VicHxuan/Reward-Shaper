---
name: reward-shaper-integrate
description: 将 Reward-Shaper 接入 RL 项目，编写可选录制或离线转换 Adapter、奖励配置与整回合 Evaluator，验证奖励一致性和独立网页查看。用于新项目接入、已有轨迹迁移或解除项目耦合。
---

# Reward-Shaper 项目接入

目标：项目产出不可变 trajectory bag 和 reward 配置，Reward-Shaper 离线显示或计算奖励。项目特有逻辑留在 Adapter，查看器不导入训练项目。接入不要求合并仓库。

## 确认版本与实际范围

从用户上下文确定两个项目的根目录并读取各自 AGENTS.md。路径通过参数或配置传入，不硬编码开发机路径。只有设计请求时交付方案和字段映射；实现请求时才修改代码、生成数据。

读取 Reward-Shaper 的 README、`docs/trajectory-v2.md`、`docs/reward-profiles.md` 和公开接口，确认当前版本。0.2 的实际能力：

- `TrajectoryRecorder` 写 v2，支持无场景、标量/固定形状数组状态、可选原始 reward。
- `RunRecorder` 保留 v1；原始加权贡献不可重复乘权重或 dt。
- `reward_shaper.rewards` 提供 `capabilities`、`evaluate`、`save_profile`；profile 可为 JSON/安全 YAML。
- `reward-shaper check-profile/evaluate <bag> <profile> --evaluator module:factory` 在项目环境计算。显式 CLI 提供可信工厂；profile 内不会执行 import 或命令。
- 查看器只读取已有结果，可比较同一轨迹的不同配置、按 reward 给轨迹着色、查看无空间状态序列。

若实际版本更旧，按源码选择兼容路线，不能将新接口当成已安装能力。参考 `docs/graft.md` 了解真实项目接入；参考 `examples/state_only.py` 了解无仿真器、具有历史动作依赖的完整范例。

## 先形成数据与奖励映射

跟踪 step、reward、reset 和 rollout，记录：源字段 → 标准字段 → 单位/坐标 → 采样时刻 → reward 依赖。重点确认：

- transition 为 `s[k] --a[k]--> s[k+1]`；reward k 对齐终点，初始状态没有奖励。
- autoreset 前真实终点的采集位置；多个 env 槽位的独立 episode 身份。
- 分项是 raw 还是最终贡献；权重、dt、裁剪、归一化、总奖励及 mask 的执行顺序。
- 上一动作、历史最小值、宽限计时、首次终止锁存、随机量或物理子步依赖。
- 环境结束、任务事件、录制停止分别保存；proximity 不能推断为成功。
- 配置来源与训练配置的一致性。用户指定训练配置优先、缺失则本地配置时，保留实际来源与回退原因，不称为已恢复的历史训练奖励。

对每项 reward 标记：可直接读取、可精确重算、只能明确估计、缺少输入。仅有位姿不能承诺恢复全部训练 reward。

## 选择 Adapter 与计算方式

优先转换已有离线数据；需要采样时增加可关闭的 recorder/observer。Adapter 位于 RL 项目或独立集成包，核心包不反向导入项目。任意 ROS bag/MCAP 不等于 Reward-Shaper 数据格式，必须先映射。

录制消费已计算贡献，不再次调用有历史状态的在线奖励函数，不推进 RNG。采集 reset 前状态并复制项目持有的可变存储。无 reward 时用空定义与 null，不补零；无空间信息时省略 scene，不伪造实体。非加和原始 total 使用 v2 的显式版本化 `reward_aggregation`。

Profile 的每项可使用 recorded、reweight 或 evaluate 来源：

- recorded 保留实际贡献。
- reweight 使用原始量；只有来源清楚、线性且原权重非零时才可反推。裁剪/归一化等不可逆操作不能通过除权重恢复。
- evaluate 由项目显式提供 `describe()` 和 `evaluate_episode(trajectory, profile)`。声明逐项输入、单位、形状、初始状态要求、输出语义及实现/依赖指纹；复用项目已有纯奖励代码。

完整回合从初始状态顺序重算，每次拥有独立历史状态。拖动时间轴只读结果。缺少输入的项保持 unavailable，显示覆盖率与已知小计；不要生成看似完整的 total。项目代码不能接受的重算参数应明确拒绝，例如缺失物理窗口时改变平滑奖励 kernel。

bag 完成后不再修改；profile 用新 ID 表示修订；结果由标准引擎按内容指纹缓存并原子发布。显示设置变化不应重算。候选任务事件与原始任务事件分开；改变终止规则必须明确计算区间，不伪造 bag 结束后的轨迹。

## 验证与交付

通过公开接口验证与项目有关的正常、终止、截断及 reset 路径：

- 检查时序、单位、坐标、最后一步、多 env 历史隔离和输入覆盖。
- 相同配置逐项比较在线/离线结果，报告容差、最大误差及首个分歧。区分训练 reward、Play 诊断与离线候选 reward。
- 改参数生成第二份结果，验证原 bag 指纹不变；检查实现、参数和输入变化不会误用旧缓存。
- 在不安装训练框架的查看器环境打开导出目录，验证配置切换、seek、曲线、事件与可用场景。
- 关闭录制或卸载可选依赖后，原入口继续运行。检查没有额外 RNG 消耗或在线历史状态变化；若进行原生仿真 smoke，使用明确、有限步数和独立输出目录。

交付 Adapter、字段映射、reward 配置、可运行导出/计算/查看命令、少量有价值的样例与验收报告。固定轨迹上的候选 reward 不代表新策略成绩。

POKRION 的六模态、各两次和近距暂停是其项目约定，不应用到其他项目。GRAFT 原生例子证明接入方式，不要求所有项目都依赖 Torch。训练、远程部署、发布和长时间批量采样不由本 Skill 隐含授权。清理本次无用临时输出，保留用户数据及正式验收材料。
