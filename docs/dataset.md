# 轨迹与 Rollout 接入

一个数据集目录对应一组共享场景和字段定义的回合。已有数组时用 `Dataset`，文件用 `reward-shaper import`，在线逐步写入仍可用 [TrajectoryRecorder](trajectory-v2.md)。每次选择新输出目录。成功后将整个目录复制到查看器，即可连同模型和点云一起回放。

## 从一条 XYZ 轨迹开始

```python
from reward_shaper import Dataset

data = Dataset("recordings/example", label="移动平台")
ep = data.create_episode("trial_1")
ep.add_trajectory(
    entity="base",
    dt=0.02,
    position=[[0, 0, 1], [0.1, 0, 1], [0.2, 0.1, 1]],
)
data.save()
```

```bash
reward-shaper serve recordings
```

至少需要两个 XYZ 位置。固定采样周期传 `dt`，不等间隔传 `time`。默认单位为秒，`time_unit` 还支持 `ms`、`us`、`ns`。绝对时间戳先减去首个采样时刻，再换算为纳秒。纳秒精度下仍须严格递增。第二个及后续实体可省略时间以复用同一时钟。多频数据先由项目按自己的规则对齐。未传姿态时默认显示球体，`orientation_available=false`。底层为兼容传输使用的单位四元数不表示实测姿态。

## 物理字段、坐标与场景

```python
data = Dataset(
    "recordings/lab",
    asset_root=".",
    scene={
        "primary": "arm",
        "obstacles": [{"id": "wall", "type": "box", "position": [3, 0, 1], "size": [1, 2, 2]}],
        "pointclouds": [{"file": "assets/lab.xyz", "point_size": 0.03}],
    },
)
ep = data.create_episode("trial")
ep.add_trajectory(
    "arm", position=[[0, 0, 0], [1, 0, 0], [1, 1, 0]],
    time=[0, 0.02, 0.05],
    euler=[[0, 0, 0], [0, 0, 45], [0, 0, 90]], angle_unit="deg",
    velocity=[[0, 0, 0], [1, 0, 0], [1, 0, 0]], velocity_frame="body",
    channels={"motor_current": [0.3, 0.4, 0.9]},
)
ep.add_trajectory(
    "cart", role="obstacle", shape="cylinder", size=[0.6, 0.6, 1.8],
    orientation=[[1, 0, 0, 0]] * 3,
    position=[[2, 1, 0.9], [2, 1.1, 0.9], [2, 1.2, 0.9]],
)
data.save()
```

上例需要 `assets/lab.xyz` 点云文件。没有环境资源时可省略 `pointclouds`。模型和点云位置使用相对于 `asset_root`（默认当前目录）的 `assets/` 子路径。模型用 `asset="assets/model.glb"`，点云支持 XYZ、PCD、PLY。导入时文件会复制到 run。静态场景、几何尺寸和点云变换都用目标世界坐标系和米制。使用 `role="obstacle"` 为动态障碍物提供与分析对象相同的运动字段。

| 输入 | 约定 |
|---|---|
| 世界系 | `world_frame="ENU"`、`"NED"`、`"Y_UP"`（将 XYZ 变为 X、−Z、Y），或给出源坐标到目标的 3×3 正交旋转矩阵 |
| 机体系 | `body_frame="FLU"`、`"FRD"` 或自定义旋转矩阵。若同时改变世界系与机体系，记录的旋转为 `B_world @ R_source @ B_body.T` |
| 姿态输入 | `orientation` 搭配 `orientation_format="wxyz"`、`"xyzw"`、`"matrix"`、`"euler"`，或直接传 `euler`。方向默认为 `body_to_world`，允许 `world_to_body` |
| 欧拉角 | 数组按 [roll X, pitch Y, yaw Z] 排列。默认 `order="ZYX"`、`convention="intrinsic"`，即 Rz(yaw) Ry(pitch) Rx(roll)。可选 XYZ 的其他排列和 `extrinsic` |
| 物理单位 | `length_unit` 取 m、cm、mm、km，`angle_unit` 取 rad、deg（或 radian、degree）。两者同时适用于对应速度、加速度的分子，导数均按每秒和每平方秒输入 |
| 线运动 | `velocity` 或 `linear_velocity`，`acceleration` 或 `linear_acceleration`。均为每个时刻的三分量向量 |
| 角运动 | `angular_velocity`、`angular_acceleration`。这些字段是角速度和角加速度向量，不是欧拉角的逐分量导数 |
| 向量坐标 | `velocity_frame`、`acceleration_frame`、`angular_velocity_frame`、`angular_acceleration_frame` 各自默认 `world`。若传 `body`，必须同时提供姿态 |
| 其他通道 | `channels` 存放与位置同长度的自定义标量序列。不同实体的自定义通道名要唯一 |

实测向量经坐标转换后保存在 `signals`，例如 `arm_velocity_x`、`arm_velocity_y`、`arm_velocity_z`，长度另存为 `arm_velocity_norm`。速度和加速度分量通过实体定义中的 `velocity_signals` 与 `acceleration_signals` 绑定。未提供的向量不写入 bag。展示时基于位置差分的估计不作为训练奖励输入。

## 记录逐步学习信号

```python
from reward_shaper import Dataset

data = Dataset("recordings/critic")
ep = data.create_episode("trial", reason="time_limit")
ep.add_trajectory(position=[[0, 0, 1], [0.1, 0, 1], [0.4, 0, 1]], dt=0.1)
ep.add_reward_terms({"progress": [0.1, 0.3], "effort": [-0.02, -0.05]})
ep.add_rollout(
    reward=[0.08, 0.25],
    action=[[0.2, 0.5], [0.3, 0.1]],
    observation=[[0, 1], [0.1, 1], [0.4, 1]],
    value=[1.1, 0.85, 0.5],
    terminated=[False, False], truncated=[False, True],
    bootstrap_mask=[1, 1], trace_mask=[1, 0],
    gamma=0.99, gae_lambda=0.95,
    log_prob=[-0.34, -0.58],
    extras={"policy_std": [[0.1, 0.2], [0.1, 0.18]]},
    events=[[], ["time_limit"]],
)
data.save()
```

对于 T 次状态转移提供 T+1 个位置。第 i 个动作与第 i 个奖励记录于位置 i+1 的时间戳。初始帧没有奖励。一个回合最多包含一段连续轨迹，reset 后调用 `create_episode` 创建新 ID。不要用自动 reset 后新回合的 Value 替代真实末状态的 Value。

- `observation` 是 T+1 个同形状态，直接写入 `states.observation`。`extras` 的各项是 T 个同形标量或数组，写入各转移终点的 `states`。动作可用 T 个标量、T×A 矩阵或命名的标量序列字典。
- `value` 可传 T+1 个连续状态价值，也可显式传两列各 T 个的 `value` 和 `next_value`。未采集时请省略。若只缺个别估计，用 `None`（CSV 留空）保留样本对齐。按需传每次转移的 `advantage`、`entropy`、`log_prob`、`task_outcome` 和 `events`（每步字符串列表）。
- 同时提供 `terminated`、`truncated`，或同时提供 `bootstrap_mask`、`trace_mask`，才将 `metadata.rollout.boundaries_known` 设为 true。未采集的边界不能当作已知的连续转移。
- `add_reward_terms` 传入已加权贡献。仅有总奖励时使用单项 `agent_total`。若只传分项，按加法计算总和。存在非线性聚合时传入真实总奖励并给 Dataset 设置 `reward_aggregation={"kind":"project","version":"clip-v1"}`，在 `context` 保存实际参数。
- 多个回合应共享同一组实体、信号、状态和奖励定义。独立场景请使用新目录。在线采集时用低层 Recorder，批量 Dataset 在保存前保留数组。

多 Critic 时可在上述 `add_rollout` 调用中用如下字段替代单头 `value`。

```python
value_heads = {
    "goal": {"value": [1.5, 1.1, 0.65], "reward_terms": ["progress"], "weight": 1.0},
    "cost": {"value": [-0.4, -0.25, -0.15], "reward_terms": ["effort"], "weight": 0.5},
}
# ep.add_rollout(value_heads=value_heads, normalization="after_fusion", ...)
```

每个头可独立声明 `gamma` 和 `gae_lambda`。`normalization` 取 `none`、`before_fusion` 或 `after_fusion`。单头和子头 `advantage` 为未归一化的训练 GAE，多头的顶层 `advantage` 保存训练实际融合值。仅用一个回合重新归一化的结果不能替代原训练批次。

## CSV、NPY、NPZ 及字段映射

```bash
reward-shaper import trace.csv --output recordings/csv
reward-shaper import positions.npy --dt 0.02 --output recordings/npy
reward-shaper import sample.npz --mapping mapping.yaml --output recordings/npz
```

CSV 使用 UTF-8 和首行列名。NPY、NPZ 需要可选依赖 `pip install 'reward-shaper[numpy]'`。文件读取禁用 pickle。NPY 支持带字段名数组、T+1 行 XYZ（三列，需要 `--dt`）或 time 与 XYZ（四列）。NPZ 读取按名称存放的数组。

无映射时自动读取 `time`、`position` 或 `x,y,z`，可选 `orientation`、`qw,qx,qy,qz`、`roll,pitch,yaw`、`velocity`、`vx,vy,vz`。标准 RL 字段按上述参数同名读取，列名 `reward.progress` 对应 `progress` 奖励项。非等间隔时需提供时间戳，不允许推测物理采样周期。

```csv
time,x,y,z,reward,value,terminated,truncated
0.00,0,0,1,,1.1,,
0.02,0.1,0,1,0.1,0.7,0,0
0.04,0.2,0,1,0.5,0.0,1,0
```

自定义字段示例 `mapping.yaml`。指定映射时只读取显式声明的字段。列名可写成字符串、字符串列表组成的向量、嵌套列表组成的矩阵，或带 `source` 的描述。文件资源相对于映射文件目录，未提供映射文件时相对于数据文件目录。

```yaml
project: example
time: {source: t_ms, unit: ms}
alignment: end
entities:
  - id: platform
    position: {source: [north, east, down], frame: NED, unit: m}
    body_frame: FRD
    orientation: {source: [roll, pitch, yaw], format: euler, unit: degree}
    velocity: {source: [vn, ve, vd], frame: world}
    channels: {current: amps}
rl:
  action: {left: u_left, right: u_right}
  value: critic
  terminated: terminal
  truncated: timeout
  gamma: 0.99
  gae_lambda: 0.95
reward_terms:
  progress: {source: r_goal, label: 接近目标}
  effort: r_energy
```

对应 T+1 行数据的转移字段默认取后 T 行（`alignment: end`），起点对齐时取前 T 行（`alignment: start`）。原本恰好 T 行的数组原样读取。只有单列连续的 `value` 和 `observation` 一样保留全部 T+1 行。`time: {dt: 0.02}` 可替代时间列。

Python 也可调用 `import_file(source, output, mapping=...)` 或 `import_arrays(columns, output, mapping=...)`。后者允许嵌套字典，按原始键名或逐层字典键（如 `robot.position`）取值。不会执行表达式或读取对象属性。
