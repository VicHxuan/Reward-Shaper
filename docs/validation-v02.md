# 0.2 独立化验收 · 2026-11-18

实现 TrajectoryBag / RewardProfile / RewardResult 分离。项目侧 Adapter 负责获取数据与奖励计算，通用查看器只依赖标准文件。v1 继续可读，v2 支持无空间场景、数组状态、分离的结束语义和显式非线性总奖励。

| 检查 | 结果 |
| --- | --- |
| SDK 回归与新契约 | 31 passed |
| GRAFT Adapter、平滑奖励、终止、训练对齐、Play 回归 | 61 passed |
| 浏览器完整回归，含可恢复删除 | 13 passed |
| 最后路径相机调整后的配置/无场景检查 | 2 passed |
| 既有 v1 MCAP | 24 条读取通过，读取前后 SHA 不变 |
| GRAFT 原生静态 geometry | 8 决策步 × 9 项 reward，重算逐项最大误差 0 |
| GRAFT 原生动态 geometry | 8 决策步 × 9 项 reward，重算逐项最大误差 0 |
| 原生 recorder 卸载 | reset 后继续 step 通过 |
| 轻量 wheel 验证 | 从 wheel 解包导入并读取 GRAFT 九项结果，无 Torch/Isaac/GRAFT 导入 |
| 前端打包 | TypeScript 与 Vite 构建通过，wheel 内静态资源逐字节匹配 |
| 桌面 / 390px 手机 | 实际渲染检查，无横向溢出；轨迹点击能定位 step |
| 接入 Skill | 格式校验通过，已安装到当前用户的 Codex skills 目录 |

原生验收调用实际 GRAFT Play 和策略推理；完整记录位于 GRAFT 的 `outputs/RL-Selector/20261118_reward_shaper_native_20261118/reward_shaper_validation.json`。改变高度系数生成第二份结果，原始 bag SHA 不变。CPU 用例另外覆盖多环境、终止与 goal-stop mask。

结果选择、同轨迹 A/B 比较、配置切换时保留光标、URL 恢复、reward 着色、无场景状态视图、旧 POKRION 末帧速度、堆叠曲线与删除恢复均有测试。还覆盖缺失输入不补零、非法原权重、dt 不重复应用、实现变化使缓存失效、显示修改复用缓存、结果完整性与路径范围检查。

通用录制目录中保留四组 GRAFT 样例：`graft/native_static`、`graft/native_dynamic`、`graft/historical_static`、`graft/historical_dynamic`；另有 `state-only` 参考 Adapter。历史 trace 的两份 reward 配置属于显式候选诊断，不冒充原训练奖励。

[网页示例](images/graft-profile-comparison.png)。界面按既有设计系统和 [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md)检查；Impeccable 机械检测未报告问题。检查修复包括配置选择与时间轴联动、空场景状态、窄屏布局，以及聚焦运动路径时的可见性。

GRAFT Evaluator 复用已记录的 smooth 和 danger 输入，只允许修改有完整输入支持的高度、近障距离与差分系数。改变平滑 kernel 或危险方向几何公式，需要扩充 recorder。浏览器暂不启动 Python worker；先在项目环境计算，再在网页选择结果。原生验收是有限步数接入测试，不是策略成绩。

正式 wheel 为 `dist/reward_shaper-0.2.0-py3-none-any.whl`。机器可读验收摘要与 wheel SHA 保存在 `.runtime/refactor-validation.json`。临时测试目录、测试服务器和构建日志已清理；正式样例、截图、wheel 与验收记录保留。
