# Reward-Shaper 独立化与跨项目接入方案

状态：0.2 已实现本方案的 A–D 闭环，兼容原有 v1。当前接口以 `docs/trajectory-v2.md`、`docs/reward-profiles.md` 为准；接入 Skill 位于 `skills/reward-shaper-integrate/SKILL.md`。验证包含 GRAFT 原生静态/动态录制与无空间场景的摆杆示例。结果存储首版采用带校验和的 JSON sidecar，复用现有原子文件发布；MCAP 继续承载轨迹。

## 1. 产品定义与核心决策

Reward-Shaper 是一个**基于离线轨迹的奖励分析工具**。用户提供一份期望分析的 reward 清单，以及一条或多条 trajectory bag，在网页中查看每步奖励、时间分布、空间分布和回合间差异。

轨迹如何生成、奖励如何定义、项目如何运行，由项目 Adapter 负责。Reward-Shaper 不负责加载策略、启动训练、选择 checkpoint 或解释具体任务的成功条件。接入采用可选依赖和独立 Adapter，不要求合并两个仓库。

用户入口保持两项输入；内部划分三个独立对象：

| 对象 | 内容 | 修改原则 |
| --- | --- | --- |
| TrajectoryBag | 原始状态、动作、时间、事件、上下文；可选原始 reward | 写完后不可变，更换 reward 配置不改轨迹 |
| RewardProfile | 要分析的奖励项、来源、计算参数、权重、显示设置及来源信息 | 可版本化，同一 bag 可配多个 profile |
| RewardResult | 某份 profile 在某条轨迹上的逐步贡献、总和、有效性和诊断 | 自动生成、可缓存、可随数据导出 |

第三项是工具的派生产物，不是要求用户额外准备的材料。已有 bag 中的 reward 可以直接作为结果来源，无需为了分层再复制一次大文件。

```mermaid
flowchart LR
    P[任意 RL 项目] --> A[项目 Adapter]
    A --> T[TrajectoryBag]
    A --> R[RewardProfile]
    T --> E[记录值读取 / 离线 Evaluator]
    R --> E
    E --> C[RewardResult]
    T --> V[独立网页查看器]
    R --> V
    C --> V
```

## 2. 现状与需要调整的地方

当前基础 SDK 只依赖 MCAP；查看器已经可以脱离 POKRION、Torch 和 Isaac 使用。保留已有的录制、读取、时间轴、场景、逐项曲线、堆叠图和数据管理能力。

具体耦合与限制如下：

| 当前位置 | 现状 | 调整方向 |
| --- | --- | --- |
| `src/reward_shaper/recording.py` | 已支持无 reward 录制；有 reward 时绑定一套定义并保存实际加权贡献 | 保留纯轨迹录制，新增独立奖励结果与轨迹的关联 |
| `src/reward_shaper/reading.py` | 只读取原始 reward，不执行计算 | 保留读取职责，计算进入独立 Evaluator 流程 |
| `src/reward_shaper/schema.py` | 至少一个三维实体，状态主要是标量信号 | 场景可选；允许无三维场景的 RL 轨迹 |
| `web/src/velocity.ts` | 按 vehicle/agent/target ID 选色并猜测速度字段 | 新数据使用显式颜色和速度绑定；旧命名放兼容转换层 |
| `web/src/TerminalVectors.tsx` | 知道 reward_terminal_outcome 的数值含义 | 使用数据中声明的任务事件、标签或字段映射 |
| README 和展示元信息 | 大量 POKRION 场景、近距阈值和六模态说明 | 主文档讲通用流程，POKRION 留在独立接入文档 |

POKRION 的 `utils/play_recording.py`、`utils/reward_shaper_adapter.py` 本来就属于项目侧，应继续留在该项目。六模态各两次、2.0 m 暂停、优先训练 reward 否则当前本地 reward，均保留为 **POKRION 接入规则**，不升级为所有 RL 项目的默认规则。

## 3. RewardProfile：区分选择、调权与重算

“reward 设置清单”不能只有一组名字。必须说明这些值从哪里来，以及是否能在这条轨迹上重算。

| 模式 | 数据要求 | 能做什么 |
| --- | --- | --- |
| recorded | bag 已保存逐项贡献 | 选择、排序、分组、着色，查看原始奖励 |
| reweight | 有未加权原值，或有足以证明可逆的贡献与原权重 | 修改线性组合权重，生成候选奖励 |
| evaluate | bag 包含计算所需输入，且有已注册项目 Evaluator | 修改奖励参数或公式实现，完整离线计算 |

一个 profile 可以声明不同来源的项，但所有结果必须对齐相同 transition；无法解释其组合语义时拒绝合成 total。首版优先交付 recorded 和整回合 evaluate，reweight 可作为显式计算方式加入，不另造一门表达式语言。

以下是支持的重算配置示例：

```yaml
schema: reward-shaper/reward-profile/1
id: navigation-candidate-a
mode: evaluate
provenance:
  source: explicit_local
evaluator:
  id: navigation.reward
  version: "1"
  output: raw_terms
parameters:
  distance_scale_m: 10.0
terms:
  - id: progress
    label: 接近目标
    weight: 1.0
    time_basis: per_transition
    color: "#007d83"
  - id: action_change
    label: 动作变化惩罚
    weight: -0.05
    time_basis: per_transition
    color: "#b35c18"
display:
  visible_terms: [progress, action_change]
  trajectory_color: progress
```

`evaluator.id` 解析到用户在本地明确注册的 Adapter，不是从 YAML 任意导入 Python。Evaluator 的能力声明提供所需字段、单位、历史依赖和参数约束；配置中的项必须与该声明匹配。

权重、时间因子和最终聚合只能有一个明确的执行者。支持 `raw_terms` 或 `weighted_contributions` 两种返回契约：前者由标准聚合器应用声明的权重及时间因子；后者由项目 Evaluator 给出最终贡献，不再乘一次。已有 v1 bag 属于后者。含非线性裁剪、归一化或其他聚合的项目必须声明聚合语义与版本，不能假设 total 永远等于可见曲线之和。

只有加权贡献而没有可靠原始定义时，不承诺可恢复 raw reward；尤其不能通过除以零权重恢复丢失的项。缺失奖励显示不可用，不填零。

显示设置与计算设置分别计算指纹：修改颜色、顺序或隐藏曲线不触发重算，也不改变完整 total。筛选后的和标为“可见项之和”。

## 4. TrajectoryBag：记录足够的事实，不固化项目类

延续 MCAP，新增版本化的数据契约；不引入数据库作为首版前提。`.mcap` 只是容器，任意 ROS bag 或第三方 MCAP 仍需要 importer 做字段与时间映射。

一个回合的基本语义是：`s[k] --a[k]--> s[k+1]`，奖励 `r[k]` 属于该 transition，默认画在终点时刻。初始状态无动作奖励，不能把 reset 后的新状态误当成上回合终点。

必备信息：

- schema 版本、run/episode/env 身份、单调递增仿真时间和 transition 索引。
- 初始状态、每步动作与终点状态；字段字典包含类型、形状、单位、坐标系和采样语义。
- 上下文：固定目标、任务参数、环境随机化实际取值等计算所需常量。
- 原项目的结束标志、任务事件，以及录制结束原因，分别保存。
- 原始数据和 Adapter 版本/指纹；可选 reward 定义、贡献及其来源。

状态首先支持标量和固定形状数值数组，避免所有项目都把关节、机器人状态或观测强行拆成零散轴名。不序列化任意 Python 对象；图像等大数据以后走引用或专用流。

`scene` 是可选显示描述，支持实体标签、形状/资源、颜色、位姿和速度字段绑定。三维显示继续采用统一坐标约定，由 Adapter 转换；二维项目可以提供平面轨迹，无空间数据时展示信号与奖励工作区，无需伪造无人机实体。

把三件事分开表达：

1. **环境回合结束**：保留项目的 terminated/truncated 原义，不把所有项目强制成 v1 的互斥规则。
2. **任务事件**：success、failure、碰撞等，由 Adapter 提供含义与时刻。
3. **录制停止**：proximity、用户暂停、预算耗尽、进程中断等。

因此 proximity 不需要与 success/fail 处于同一分类。原始事件与候选 profile 重新计算出来的事件也分别保存。

## 5. 离线计算：以完整回合为接口

建议只有两个项目计算接口，隐藏历史状态、张量布局和框架细节：

```python
# 已实现的 Evaluator 协议；计算结果由引擎校验与发布。
describe() -> RewardCapabilities
evaluate_episode(trajectory, profile) -> RewardResult
```

`RewardCapabilities` 声明输入字段、单位/坐标、所需上下文、支持的 reward 项、输出语义以及初始历史状态要求。执行前先检查 bag 是否满足要求，给出逐项的可用/缺失报告。

`evaluate_episode` 每次创建独立的奖励计算状态，从初始状态顺序处理整回合。上一动作、最近距离、宽限计时、首次成功锁存等都在该次计算内部推进。网页拖动只读取已算出的数组，不能拖到某帧就直接调用一次有历史依赖的 reward 函数。

如果奖励依赖接触力、传感器噪声、物理子步最近距离或隐藏缓存，必须在导出阶段补记相关信息，或者只展示已记录奖励。仅有两端位姿无法精确恢复子步碰撞；差分速度也不能冒充原始测量。估计计算必须显式选择并标记，不能冒充与训练一致。

运行分工：

- 通用查看器安装在轻量 Python 环境，读取标准 bag/profile/result。
- 项目 Evaluator 在项目自己的 Python 环境执行，可依赖项目奖励代码、NumPy 或 Torch。
- 首版使用项目侧离线命令生成结果文件；查看器不自动导入项目代码，也不要求启动仿真器。
- 后续网页调参通过显式配置的本地 worker 提交计算任务；不让 bag 或配置携带任意可执行命令。

尽量复用项目已有的纯奖励计算逻辑。无法脱离仿真器的奖励可先在项目运行时导出贡献，再逐步抽出纯计算模块，不为接入工具重复维护第二套公式。

## 6. 结果、缓存与正确性

RewardResult 包含 trajectory 内容指纹、episode、计算配置指纹、Evaluator 代码/依赖版本、逐步 raw 值（若可获得）、最终贡献、total、有效性、事件和诊断。

缓存键覆盖**全部语义输入**：轨迹及依赖上下文的内容指纹、有效计算配置、Evaluator 实现与相关依赖版本、计算引擎版本。不能只使用文件路径、mtime 或展示名称。候选计算存在随机性时须声明种子和确定性条件，不可复用无法确定身份的缓存。

结果可用独立 MCAP 保存逐步数值，JSON 保存摘要和指纹；复用已有序列化基础，不要求引入另一套列式存储。写入先落临时文件，完成校验后原子发布；未完成结果不作为成功缓存。轨迹删除进回收目录时关联结果随之处理，不产生悬空的可见回合。

总和检查区分：原始环境总奖励、原始逐项贡献和、候选 profile 总奖励、当前可见项之和。项目如果使用非加和的最终处理，显式记录处理方式及前后值。任一必需项缺失时，完整 total 不可用；可另显示已知项小计和覆盖率。

首次接入需用相同轨迹和相同配置做在线/离线逐项对照，给出最大误差、首个不一致 transition、终止事件差异及项目规定的数值容差。POKRION Play 的诊断 reward 与真实训练 reward 分开标注，不能因为数值可读就认定两者等价。

离线更换奖励是在固定轨迹上分析。它不会改变策略动作，也无法生成原 bag 结束后的数据；改变成功阈值后，只能标出候选终止点及明确规定的计算区间，不能把轨迹截断后的候选回报当成新策略评估成绩。

## 7. 网页体验

主流程：**选择数据集/回合 → 选择 RewardProfile → 检查可用性 → 查看或计算 → 联动分析**。

在现有视觉系统上调整信息结构，不重做一套无关的页面：

- 数据区：bag、episode、profile 和结果状态；显示 recorded/recomputed、配置来源和计算版本。
- 中间区域：有场景时显示轨迹，支持按某个 reward 项或 total 给轨迹段着色；颜色图例可切换每步/累计值，点击轨迹段同步定位时间轴。
- 右侧：保留逐项曲线、正负堆叠图、逐步数值；新增 profile 切换和缺失项说明。
- 比较：先支持“同一轨迹、不同奖励配置”，再沿用“不同回合、同一配置”；比较时明确时间对齐和共享色标范围。
- 无空间数据：中间区域改用状态/动作随时间的视图，奖励分析仍完整可用。
- 结束信息：分别展示录制停止原因、原始任务结果及候选配置结果。

曲线降采样仅影响绘图，逐步检查和导出使用原始值。多频输入必须在 Adapter 中声明对齐规则；离散事件不插值，未经声明的信号不自动插值。长回合后续支持分块读取和时间范围查询，不要求首版加载全部数据到浏览器。

## 8. 跨项目接入 Skill

名称：`reward-shaper-integrate`。随仓库发布，可复制到 agent 的技能目录；其任务是根据实际项目产出 Adapter、profile 和验收数据，不是把 POKRION 的目录结构复制到别处。

执行流程：

1. 读取两个项目的约束和实际版本，确认当前 SDK 支持哪些模式，区分提案与已实现能力。
2. 找到 step/reward/reset/rollout 数据流，确认奖励在何时计算、是否已有逐项贡献、是否使用历史状态。
3. 形成字段映射和能力表：每项 reward 的输入、单位、时序、权重、dt、缺失信息及重算可行性。
4. 优先从已有离线文件转换；没有合格数据时再增加可选录制 hook，保持关闭时原流程独立运行。
5. 导出标准 bag 和 profile；需要重算时实现项目侧 Evaluator 并生成标准结果。
6. 用正常与终止/截断回合验证数据对齐、奖励一致性、离线查看及卸载后的原项目行为。
7. 交付接入说明、可运行命令、来源与验证报告，列出尚不支持的奖励项。

Skill 应允许 agent 发现能力不足后交付 recorded 模式，明确不能重算的原因；不能编造不存在的 SDK 接口、自动改奖励公式或套用六模态基准。训练、远程部署和长时间批量采样不由接入 Skill 隐含授权。

## 9. 实施顺序与验收

| 阶段 | 工作 | 可验证的完成条件 |
| --- | --- | --- |
| A：数据与语义分离 | v2 契约、profile/result 模型；旧 v1 兼容读取；去除 UI 项目字段猜测 | 现有所有 bag 原值不变，POKRION 语义通过兼容映射展示 |
| B：独立查看 | recorded profile、场景可选、轨迹着色、配置切换 | 不安装 POKRION/Torch/Isaac 的环境能独立查看导出包 |
| C：离线计算 | 能力检查、整回合 Evaluator、缓存、逐项对照 | 同一 bag 可生成两个配置结果，原文件指纹不变；状态型奖励通过一致性验证 |
| D：证明可复用 | POKRION Adapter + 一个非无人机参考 Adapter，例如摆杆控制；完成 Skill 验收 | 第二项目只新增 Adapter/数据描述，不改核心或网页；关闭接入后两个项目均正常运行 |

关键回归还包括：缺失输入不补零、零权重项不可逆提示、reset 前末帧采集、多个 env 不串历史、不可用 total 的明确呈现，以及旧数据删除/恢复行为。

建议首轮做到 A–D 的最小闭环，暂不加入视频、任意 Python 表达式编辑器、远程任务调度或多频传感器平台。最终独立性的验收标准是：**换一个 RL 项目只需换 Adapter、bag 和 profile，不需要修改 Reward-Shaper 核心与前端。**
