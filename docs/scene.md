# 三维场景与运动通道

最小输入是一条带时钟的 XYZ 轨迹。用 [Dataset](dataset.md) 给每个运动对象添加轨迹，静态几何和点云放在 `scene` 中。下面的例子只用到 Python 标准库和 Reward-Shaper。它会在当前目录创建一个新 run 和一份演示用的 XYZ 源文件。

```python
from pathlib import Path
from reward_shaper import Dataset

root = Path("scene-input")
(root / "assets").mkdir(parents=True)
(root / "assets" / "floor.xyz").write_text(
    "".join(f"{x / 10} {y / 10} 0\n" for x in range(41) for y in range(-10, 11))
)
scene = {
    "primary": "tool",
    "obstacles": [
        {"id": "wall", "shape": "box", "size": [2, .1, 1], "position": [2, 1, .5]},
        {"id": "post", "shape": "cylinder", "radius": .15, "height": 1.2,
         "position": [3, -.8, .6], "color": "#b35c18"},
    ],
    "pointclouds": [
        {"file": "assets/floor.xyz", "point_size": .04, "scale": 1},
    ],
}
run = Dataset("recordings/scene-example", scene=scene, asset_root=root)
episode = run.create_episode("pass")
episode.add_trajectory("tool", dt=.5, position=[[0, 0, .6], [2, 0, .6], [4, 0, .6]])
episode.add_trajectory("cart", role="obstacle", shape="sphere", size=[.4] * 3,
                       position=[[1, .8, .2], [1, .5, .2], [1, .2, .2]])
episode.add_reward_terms({"progress": [2, 2], "clearance": [-.1, -.4]})
run.save()
```

本例只提供位置，查看器用球标记 `tool`，从第二个采样点起显示速度差分估计 4 m/s。选中 `clearance` 为轨迹着色，第一段对应 −0.1，第二段对应 −0.4。点击线段会定位到该步终点。`cart` 随帧移动，和 `wall`、`post` 共用障碍显隐开关，点云独立开关。

## 坐标与对象

- 场景使用右手系，Z 轴向上，长度为米。动态位姿逐帧给出，固定几何体给出世界坐标系下的中心 `position`。姿态 `orientation` 为局部坐标到世界坐标的单位四元数，顺序 WXYZ。静态几何体省略姿态时与世界轴对齐。
- `scene.primary` 为默认分析对象的 ID。跟随视角、路径视角和轨迹着色都针对选中的分析对象。默认显示完整轨迹，缺少标量值的线段显示为灰色。重新计算 rollout 时复用现有相机和轨迹几何体。
- 通过 `ep.add_trajectory` 输入四元数或欧拉角时，查看器在选中对象处显示局部 X、Y、Z 三轴，依次用红、绿、蓝表示。省略姿态时，`orientation_available=false`，只画点或球。需要显示有方向的模型或动态盒子时请提供姿态。低层 `TrajectoryRecorder` 若省略姿态，同样要在实体声明中标记 `orientation_available=false`。
- 动态障碍物也是实体，设置 `role="obstacle"`，复用同一采样时钟。模型显示倍率只影响分析对象。障碍物与点云保持实际尺寸，所有显示设置都不会修改记录。
- 每个对象使用唯一 `id`。点云未指定 ID 时按顺序使用 `cloud_0`、`cloud_1` 等名称。`color` 接受 `#RRGGBB` 颜色。

## 轨迹色阶

两条轨迹对比时使用同一色标。记所选通道在两条轨迹中的最大绝对值为 $M$。负值偏红，正值偏青，零值居中。默认线性色阶的强度为 $|x|/M$。当少数终点奖励远大于沿途奖励时，切换到对称对数色阶，强度为 $\ln(1+1000|x|/M)/\ln(1001)$。两种色阶在零点和正负端点保持相同颜色。所有数值为零时整条轨迹使用中间色。

## 几何和外部资源

| `shape` | 形状与尺寸 |
|---|---|
| `point` | 固定像素大小的位置标记 |
| `box` | `size=[x, y, z]` 为全长 |
| `sphere` | `radius` 为半径，或用 `size` 给出三个轴的全径 |
| `cylinder` | `radius` 与 `height`，或用 `size` 给出局部 X、Y 直径与 Z 高度 |
| `capsule` | 局部 Z 方向的总高度含两个半球，至少等于直径。X、Y 直径必须相同 |
| `mesh` | 必须提供 `asset="assets/object.glb"`。模型使用文件本身的米制尺寸，`size` 描述加载期间和失败时使用的替代盒子 |

底层场景字典接受 `type` 作为 `shape` 别名。圆形几何体可用半径和高度，写入 bag 时统一转换成 `size`。`ep.add_trajectory` 的运动对象使用 `shape` 与 `size`。提供 `asset` 的其他形状也可在 GLB 加载后换成模型。GLB 应内嵌材质、纹理和几何，原点对齐对象定位点，导出时先转换到场景使用的局部轴。

点云通过 `scene.pointclouds` 声明，一个文件对应一份静态点云。

| 字段 | 含义 |
|---|---|
| `file` | PCD、PLY 或 XYZ 文件。PLY 取顶点，XYZ 每行空格分隔 `x y z` 或 `x y z r g b`，RGB 为 0 到 255 |
| `frame` | 默认为 `world`，保留该值。每帧变化的传感器点云需要先在项目侧配准 |
| `scale` | 将文件坐标换算成米的正比例因子，默认 1。毫米坐标传 0.001 |
| `position`、`orientation` | 默认零平移、单位旋转。先做单位换算，再旋转，最后平移 |
| `point_size` | 显示点尺寸，默认 0.04 米 |
| `color` | 指定后覆盖文件中的点颜色。省略时优先使用点颜色 |

`Dataset` 会把 `asset_root` 下声明的 `assets/` 文件复制进 run。直接使用底层录制器时，自行将资源放在 run 中对应的相对路径。共享时带上整个 run 目录。界面会提示无法加载的资源文件名，其余轨迹和曲线仍可回放。

## 速度与加速度

`Dataset` 自动处理向量绑定、坐标和单位转换。使用底层录制器时，可为动态实体声明 `velocity_signals=["vx", "vy", "vz"]`、`acceleration_signals=["ax", "ay", "az"]`，分别绑定该帧世界坐标系中的 XYZ 速度和线加速度分量。单位分别为 m/s 与 m/s²。

- 当前帧读数优先使用完整记录的速度，包括零值。缺少任意分量时，按相邻两帧位置差除以实际时间差估计，首帧保留缺测。当前箭头表示速度方向，速度大小见读数。末帧各对象的箭头按统一比例显示，静止时不画箭头。
- 已有 `<id>_velocity_norm` 或 `<id>_acceleration_norm` 时直接使用。若项目另存了模长，可用实体的 `speed_signal` 和 `acceleration_norm_signal` 分别指定标量通道名，避免重复显示。标量无法提供箭头方向。
- 缺少模长时，展示层分别生成 `motion.<id>.speed` 和 `motion.<id>.acceleration`。有完整记录的向量时取其模长，缺测时用差分。来源标在信号名称中。
- 差分加速度用相邻**速度向量**之差除以时间差后再取模。位置差分得到的速度对应采样区间中点。只有位置时，至少需要三个采样点才能显示一次加速度估计，结果放在第三个点。曲线不使用未来样本。
- 自动补充的通道仅用于查看和轨迹着色，不写回 MCAP，不参与奖励计算。

选择 Rollout 指标着色时，选区外轨迹用浅蓝色标出，选区内缺失值为灰色。
