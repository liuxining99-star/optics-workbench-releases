# 光谱分析工作台

[进入合并工作台](https://liuxining99-star.github.io/optics-workbench-releases/workspace/) · [原合集与下载](https://liuxining99-star.github.io/optics-workbench-releases/) · [独立膜厚分析](https://liuxining99-star.github.io/optics-workbench-releases/film/) · [独立退火光谱](https://liuxining99-star.github.io/optics-workbench-releases/pl/) · [发行记录](https://github.com/liuxining99-star/optics-workbench-releases/releases)

在桌面版 Edge 或 Chrome 中选择光谱类型，同一标签页可以切换测厚与荧光分析。光谱在本机处理。切换时保留各自的实验、图表和计算，关闭或刷新前请分别保存工程。

| 已有数据 | 从这里开始 |
| --- | --- |
| 透射率 T | [透射率测厚](https://liuxining99-star.github.io/optics-workbench-releases/workspace/#transmission)可直接读入波长与透射率两列。吸收法需要合适的基线和吸收系数，或用同条件的已知厚度样片标定。有清晰干涉条纹时，可用有效折射率估算膜厚。单份透射率谱无法在任意条件下唯一确定膜厚。 |
| 反射率 R | [反射率测厚](https://liuxining99-star.github.io/optics-workbench-releases/workspace/#film)支持单层膜拟合、干涉测厚、膜系模拟和趋势图。多文件可先预览并指定列。 |
| 荧光 PL | [荧光分析](https://liuxining99-star.github.io/optics-workbench-releases/workspace/#pl)支持文本与 Excel 的工作表和列选择、峰参数趋势、荧光图、分峰和残差。初始图为合成示例。 |
| 原始计数 | 使用样品谱、参考谱和暗谱[换算 T](https://liuxining99-star.github.io/optics-workbench-releases/workspace/#raw-t)或[换算 R](https://liuxining99-star.github.io/optics-workbench-releases/workspace/#raw-r)。R 需填写标准板的反射率。已换算的百分数直接导入相应类型。 |

在透射率图中点击「框选波段」后拖动可改变吸收法的计算范围。按住 Shift 拖动只会缩放显示。反射率页可点「放大图组」同时看多张图，按 Esc 恢复布局。

| 操作 | 位置 |
| --- | --- |
| 切换类型 | 顶部「透射率」「反射率」「荧光」按钮。使用 `Alt+1`、`Alt+2` 切换膜厚和荧光模块 |
| 查找工具 | `Ctrl+K` 或点放大镜，输入「膜厚趋势 纵坐标」等关键词。上下键选择，回车执行，Esc 关闭 |
| 编辑图形 | 双击相应的图标题、轴标题、刻度或曲线。膜厚的「工作表作图」可选列并追溯原文件 |
| 打开工程 | 点击左上角光谱图标，选「打开工程」，或按 `Ctrl+O`。透射单谱使用 `.tspec`，膜厚实验使用 `.houduqt`，荧光使用受支持的 `.plproj`、`.json` 和 `.tar` 工程 |
| 保存当前实验 | 点击右上角「保存工程」，或从「Origin 与导出」选择当前类型的导出方式。原始三谱的测厚参数可另存为设置文件 |
| 在 Origin 中继续 | 导出数据和相应绘图脚本，在 Origin 内运行脚本并选择数据。需要可继续编辑的工程时，在 Origin 中另存为 `.opju` |
| 保存分峰结果 | 从退火主界面进入分峰时，「保存退火工程」会把分峰结果写回退火工程。按原始坐标导入并分峰时，用「另存分峰工程」下载完整的 `.plproj`，当前分峰窗口会保留 |
| 设置启动模块 | 打开「界面设置」的布局页，找到「工作台通用」。总览与复核、停靠与悬浮可分别选择同步，默认各自保留 |
| 继续设置图表 | 在退火的「界面设置」中点「保存并打开」会一并保存通用选项。想放弃本次修改可按 `Esc` |
| 检查更新 | 点击左上角光谱图标，选「检查更新」。有更新时，可保存工程后在新标签页打开新版 |

浏览器限制后台服务时，膜厚拟合的暂停功能可能不可用。合并工作台加载受阻时，可从首页进入各自的独立工作台。

| 工作台 | 用途 | Windows 离线包 |
| --- | --- | --- |
| 膜厚分析 | 拟合膜厚和折射率，查看趋势、变化速率与残差 | [下载膜厚分析](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/04-Web-Windows.zip)，完整解压后双击 `Open04.exe` |
| 退火光谱分析 | 查看 PL 光谱、荧光图和峰参数趋势，在同一工作台进行单峰拟合、分峰与残差复核 | [下载退火光谱分析](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/05-Workbench-Windows.zip)，完整解压后双击 `Open05.exe` |

在线版可直接用电脑浏览器打开。原来的高级拟合书签会转到退火光谱工作台。换网址、浏览器或电脑前，请先导出工程，在新位置重新导入。使用 Origin 原生联动需要安装 Origin 的 Windows 电脑和配套助手。

更新时会保留上一版膜厚工作台的计算和绘图文件。已有标签页可继续使用，完成当前任务并导出工程后再加载新版。

Windows 离线包请解压到新目录，打开启动器并保留窗口。说明中的 127.0.0.1 只在这台电脑启动离线包期间有效。

下载后可用[发行文件 SHA-256 校验值](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/SHA256SUMS.txt)核对压缩包。

<!-- optics-release-version -->
本次发行 [v2026.12.18-optics.7](https://github.com/liuxining99-star/optics-workbench-releases/releases/tag/v2026.12.18-optics.7)。校验清单 SHA-256 为 `b9a27422b24c262a81a493af91e1f98fef7dd3ddb4a7e1f60522b8c2ff31b0bb`。
<!-- /optics-release-version -->
