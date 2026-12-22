---
name: "Reward-Shaper · 飞行分析台"
description: "以连续浅色工作面同步检查飞行轨迹、奖励与时间。"
colors:
  surface: "#f4f7f9"
  paper: "#fff"
  rail: "#e7eef3"
  ink: "#183244"
  muted: "#526777"
  line: "#c5d2dc"
  accent: "#007d83"
  target: "#b35c18"
  danger: "#a52b39"
  selected: "#d7e9ee"
  signal-blue: "#426eac"
  signal-purple: "#8055a1"
  signal-ochre: "#a66a12"
  signal-rose: "#b94661"
  signal-cyan: "#337a94"
  signal-green: "#527833"
  signal-brown: "#8e6251"
typography:
  headline:
    fontFamily: "system-ui, \"Noto Sans SC\", \"Microsoft YaHei\", sans-serif"
    fontSize: "22px"
    fontWeight: 650
  title:
    fontFamily: "system-ui, \"Noto Sans SC\", \"Microsoft YaHei\", sans-serif"
    fontSize: "14px"
    fontWeight: 650
  body:
    fontFamily: "system-ui, \"Noto Sans SC\", \"Microsoft YaHei\", sans-serif"
    fontSize: "13px"
  label:
    fontFamily: "system-ui, \"Noto Sans SC\", \"Microsoft YaHei\", sans-serif"
    fontSize: "12px"
  measurement:
    fontFamily: "ui-monospace, \"Cascadia Mono\", Consolas, monospace"
    fontSize: "20px"
  signal-value:
    fontFamily: "ui-monospace, \"Cascadia Mono\", Consolas, monospace"
    fontSize: "12px"
rounded:
  square: "0"
  control: "2px"
spacing:
  1: "4px"
  2: "8px"
  3: "12px"
  4: "16px"
  6: "24px"
  8: "32px"
components:
  button-default:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  button-play:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    width: "36px"
    padding: "6px 10px"
  button-danger:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.danger}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px"
  segmented-active:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "5px 10px"
  episode-selected:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.square}"
    padding: "14px 10px"
  event-tag:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
    rounded: "{rounded.square}"
    padding: "4px 6px"
  analysis-panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.square}"
---

# Design System: Reward-Shaper

## Overview

**Creative North Star: "飞行分析台"**

飞行分析台把离线回合当作可逐帧检验的测量记录。浅冷灰工作面、深海军蓝结构线和窄目录形成稳定框架；轨迹、奖励与时间共享清晰的阅读顺序。

视觉密度服务于操作与比对。实体青色与目标赭橙保持含义，测量值采用等宽数字；信息依靠对齐、分隔线与小幅底色变化组织。

**Key Characteristics:**
- 连续工作面，分区依靠边界和对齐。
- 轨迹与奖励保持邻接，时间轴紧跟轨迹。
- 实体色稳定，数值使用等宽字体和 tabular-nums。

### 三种方向与选择
| 方向 | 排版与层级 | 色彩与字体 | 交互语言 |
| --- | --- | --- | --- |
| 飞行分析台（采用） | 窄目录、主轨迹视窗、连续曲线栏；时间轴紧邻轨迹 | 冷灰白、海军蓝、青/橙实体；系统无衬线与等宽测量值 | 选回合、逐帧、终点检查；终点速度标尺为特征 |
| 实验记录册 | 上下展开的实验记录，单回合叙述优先 | 黑白与紫色强调；衬线章节与无衬线数据 | 顺序审阅、折叠记录、报告阅读 |
| 暗色示波器 | 高密度曲线优先，轨迹成为辅助窗 | 炭黑、低亮度彩色信号；等宽数值与紧凑无衬线 | 通道选择、缩放、时间游标 |

选第一种：同时观察运动与奖励是核心任务，目录和分析区权重不对称。不开营销式大标题，不使用渐变、装饰图标和圆角卡片阵列。


## Colors

冷灰中性色承载长时间分析；少量青色强调操作与飞行实体，赭橙标识目标。

### Primary
- **测量青（accent）**：飞行实体、播放按钮、时间轴和共同时间游标；选中底色使用 selected。

### Secondary
- **目标赭橙（target）**：目标实体、事件刻度与未完成状态。
- **警示红（danger）**：删除操作与资源错误，配合文字说明。

### Tertiary
- **信号序列（signal-*）**：与 accent 一同组成八通道循环，按通道顺序保持一致；仅用于数据表达，不用于页面装饰。

### Neutral
- **冷纸面（surface / paper）**：总工作面与轨迹、曲线内容面。
- **目录灰（rail）**：录制目录背景。
- **海军墨（ink）**：正文、页眉背景与分析区顶边。
- **说明灰（muted）**：单位、说明和次级元信息。
- **分隔灰（line）**：字段描边、目录行与分析分区边界。

**The Stable Signal Rule.** 实体和通道在轨迹、图例、曲线与数值中保持相同颜色含义；比较回合同时使用线型区分。

## Typography

界面采用系统 UI 无衬线栈，中文回退至 Noto Sans SC / Microsoft YaHei；测量值采用 Cascadia Mono / Consolas 等宽栈。所有数字启用 tabular-nums。字体尺寸和字重以 frontmatter 为准。

- **Headline**：操作页标题，保持紧凑，不作为宣传型 display 字体。
- **Title**：轨迹、奖励等分区标题。
- **Body / Label**：操作文字与次级说明。
- **Measurement / Signal value**：概览测量值与逐通道读数；单位保持次级视觉权重。

## Layout

桌面目录宽 224px，主区 padding 24px。分析网格采用 `minmax(0, 1.55fr) minmax(320px, 1fr)`、20px 栏间距；轨迹与奖励并排，时间轴紧邻轨迹下方，终点速度随后展开。

1200px 以下目录缩至 196px，分析栏间距 12px；980px 以下分析区纵排；640px 以下目录移至顶部，列表最大高度 220px，主区保持单列。轨迹视窗桌面高 380px，1700px 以上高 460px，980px 以下 360px，640px 以下 320px。比较视窗在 1200px 以下上下排列，每个至少 300px。

布局复用 frontmatter 的间距尺度；工具条和操作区允许换行。长名称以截断或换行处理，不扩大页面宽度。

## Elevation & Depth

常驻界面以底色、细分隔线和分析面顶部深色边界建立层级。选中目录行使用底部青色内描线；这是状态标记，不是浮起的容器。仅删除确认对话框使用柔和投影与遮罩，具体值记录在 sidecar。

**The Continuous Worksurface Rule.** 常驻分析区域以平面底色和分隔线组织，阴影仅用于模态层。

## Shapes

工作面与列表行保持直角；按钮和表单使用轻微折角。图例以小方块区分信号，目录录制状态使用小圆点；不将状态点扩展为装饰符号。

## Components

### Buttons
普通按钮使用纸白背景、灰色描边；悬停变为 selected 底色。播放按钮使用实体青与白色图标，删除按钮使用警示红文字；轻量操作采用透明背景。普通按钮最小高度 32px；粗指针设备为 44px，分段按钮为 40px。键盘焦点使用 2px 青色外框与 3px 偏移，禁用控件降低不透明度并保留不可操作状态。

### Inputs / Fields
输入与选择框采用纸白背景、细描边和 8px 内间距；搜索提示用说明灰，焦点遵循统一外框。标签保持可见，不以占位符代替。

### Navigation
目录行以纸白背景和青色底线指示选中；回合名、时间和 return 使用紧凑等宽读数。分段选择器使用浅青底色与加重文字表示当前项。列表按行使用 content-visibility，不要求达到某个行数后才启用。

### Chips
事件标签以 selected 底色、小字号和直角矩形呈现，保留真实事件名。

### Analysis surfaces
轨迹和曲线共享平面容器与深色顶边，标题栏和工具条用细线分隔。多通道曲线沿纵向连续展开，不逐项包装为独立圆角卡片。

### Timeline and terminal velocity
时间轴展示当前时刻、总时长和事件刻度，播放、逐帧、定位末帧均使用明确按钮。终点速度区固定展示最后记录时刻的世界坐标速度与来源；箭头使用共同单位比例，加粗世界坐标箭杆并在端点标注实体名称和 m/s；终点视角覆盖箭头端点，静止时显示无方向，旧数据差分估计明确标注。

### Dialog
删除确认使用原生 modal dialog；正文说明回收位置，取消操作先获得焦点。提交中禁用操作，错误在对话框内显示。常驻视图不自动播放；系统 reduced-motion 时关闭过渡与动画。

## Do's and Don'ts

### Do:
- Do 使用浅色工作面、海军蓝结构和稳定的实体配色。
- Do 保留时间单位、数据来源与记录结束状态；A/B 曲线同时用实线和虚线区分。
- Do 为键盘操作提供可见焦点，为触控保留更大的操作目标。
- Do 在窄屏将分析区纵排，并限制目录高度。

### Don't:
- Don't 使用通用 SaaS 模板式营销大标题、渐变或圆角卡片阵列。
- Don't 用颜色作为比较回合和信号状态的唯一线索。
- Don't 为日常分区添加悬浮投影或装饰图标。
