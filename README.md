# 光谱分析工作台

[进入合并工作台](https://liuxining99-star.github.io/optics-workbench-releases/workspace/) · [原合集与下载](https://liuxining99-star.github.io/optics-workbench-releases/) · [独立膜厚分析](https://liuxining99-star.github.io/optics-workbench-releases/film/) · [独立退火光谱](https://liuxining99-star.github.io/optics-workbench-releases/pl/) · [发行记录](https://github.com/liuxining99-star/optics-workbench-releases/releases)

两种分析可以在同一标签页切换。首次使用某个模块时才会加载它。切换会保留本页已打开的实验、选区、图表和正在进行的计算，关闭或刷新前请分别保存工程。

| 操作 | 位置 |
| --- | --- |
| 切换模块 | 左上角的「膜厚分析」「退火光谱」，或按 `Alt+1`、`Alt+2` |
| 打开工程 | 点击左上角光谱图标，选「打开工程」，或按 `Ctrl+O`。膜厚使用 `.houduqt`，退火使用受支持的 `.plproj`、`.json` 和 `.tar` 工程 |
| 保存当前实验 | 在工作台菜单选择「导出膜厚工程」或「保存退火工程」。两种工程的计算模型、数据、参数和 Origin 选区各自独立 |
| 保存分峰结果 | 从退火主界面进入分峰时，「保存退火工程」会把分峰结果写回退火工程。按原始坐标导入并分峰时，用「另存分峰工程」下载完整的 `.plproj`，当前分峰窗口会保留 |
| 设置启动模块 | 打开「界面设置」的布局页，找到「工作台通用」。总览与复核、停靠与悬浮可分别选择同步，默认各自保留 |
| 继续设置图表 | 在退火的「界面设置」中点「保存并打开」会一并保存通用选项。想放弃本次修改可按 `Esc` |
| 检查更新 | 点击左上角光谱图标，选「检查更新」。有更新时，可保存工程后在新标签页打开新版 |

建议使用桌面版 Edge 或 Chrome。浏览器限制后台服务时，膜厚拟合的暂停功能可能不可用。合并工作台加载受阻时，可从原合集使用上方两个独立入口。

| 工作台 | 用途 | Windows 离线包 |
| --- | --- | --- |
| 膜厚分析 | 拟合膜厚和折射率，查看趋势、变化速率与残差 | [下载膜厚分析](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/04-Web-Windows.zip)，完整解压后双击 `Open04.exe` |
| 退火光谱分析 | 查看 PL 光谱、荧光图和峰参数趋势，在同一工作台进行单峰拟合、分峰与残差复核 | [下载退火光谱分析](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/05-Workbench-Windows.zip)，完整解压后双击 `Open05.exe` |

在线版可直接用电脑浏览器打开。原来的高级拟合书签会转到退火光谱工作台。换网址、浏览器或电脑前，请先导出工程，在新位置重新导入。使用 Origin 原生联动需要安装 Origin 的 Windows 电脑和配套助手。

更新时会保留上一版膜厚工作台的计算和绘图文件。已有标签页可继续使用，完成当前任务并导出工程后再加载新版。

Windows 离线包请解压到新目录，打开启动器并保留窗口。说明中的 127.0.0.1 只在这台电脑启动离线包期间有效。

下载后可用[发行文件 SHA-256 校验值](https://github.com/liuxining99-star/optics-workbench-releases/releases/latest/download/SHA256SUMS.txt)核对压缩包。

<!-- optics-release-version -->
本次发行 [v2026.12.16-optics.2](https://github.com/liuxining99-star/optics-workbench-releases/releases/tag/v2026.12.16-optics.2)。校验清单 SHA-256 为 `14a07d423d8706b990cb4c057aa92c643a49a9710840cff2478f8be73b025674`。
<!-- /optics-release-version -->
