# Reward-Shaper 通用接口与职责边界

当前版本为 0.5.0。项目侧负责原始数据、训练语义和字段映射，工具侧负责校验、存档、固定轨迹上的分析与可视化。

| 层 | 入口 | 不变量 |
| --- | --- | --- |
| 接入 | [Dataset 与文件导入](dataset.md)、[逐步录制](trajectory-v2.md) | 空间轨迹至少有时间和 XYZ。共享时间轴的实体可以有不同的可选字段 |
| 物理与场景 | [坐标变换与图层](scene.md) | 统一到右手 Z 向上、米、WXYZ。实体由 ID、角色和几何体描述。无姿态时不显示朝向 |
| 训练数据 | [Rollout](rollout.md) | T+1 个状态、T 个转移。奖励、Critic、边界与动作按同一转移编号存储 |
| 奖励计算 | [配置与结果](reward-profiles.md) | 计算结果与录制分离。显式声明计算器才可运行项目代码 |
| 本地服务 | `server.py`、`workbench.py` | 发布独立配置，校验结果身份，按原始任务结果分组。当前选区不改变样本集合 |
| 查看器 | `web/src/Scene.tsx`、`web/src/rollout/` | 共享游标，按终点取样。只在前端派生视图，窗口调整无需重新读取 MCAP |

增加一个新项目时，先尝试列映射。只有无法直接导出的任务字段才需要编写项目侧适配器。跨项目不用新增 UI 分支，也不用给实体固定命名。旧数据的命名约定仅用于兼容读取。详细接入与卸载检查见 [Skill](../skills/reward-shaper-integrate/SKILL.md)。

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
