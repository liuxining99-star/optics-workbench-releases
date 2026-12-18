// Generated offline. Only the user can run this script in Origin's embedded Python.
// https://docs.originlab.com/originpro/classoriginpro_1_1graph_1_1GPage.html
// https://docs.originlab.com/originpro/classoriginpro_1_1worksheet_1_1WSheet.html
export function originScript(kind) {
  if (!['t','r','pl'].includes(kind)) throw new TypeError('请选择透射率、反射率或 PL 光谱。');
  return String.raw`# -*- coding: utf-8 -*-
# 在 Windows Origin 中打开「窗口 → 脚本窗口」，运行 run -pyf "本脚本的完整路径"
# 选择已处理的 CSV。横轴按 nm 读取，T/R 为百分数原值，PL 为实测强度。
# 脚本只向当前工程新增工作簿和图页，工程请自行另存为新的 .opju。
# https://docs.originlab.com/python/run-python-in-origin/
def _optics_plot_csv():
    import csv
    from itertools import chain
    import json
    import math
    import re
    import tempfile
    import unicodedata
    from pathlib import Path
    import originpro as op

    if op.oext:
        raise RuntimeError("请在 Origin 内置 Python 中运行。")
    kind = "${kind}"
    label, unit = {"t": ("透射率 T", "%"), "r": ("反射率 R", "%"),
                   "pl": ("PL 强度", "")}[kind]
    manual = "保留工程请在 Origin 中选择「文件 → 另存为」，输入未使用的新 .opju 文件名。"
    if kind == "pl":
        prompt = "选择 PL 光谱 CSV，如绘图包解压后的 spectra-1.csv"
    else:
        prompt = "选择已处理的" + label + "光谱 CSV（波长 nm，百分数 %）"
    name = op.file_dialog("*.csv", prompt)
    if not name:
        return
    src = Path(name)

    def key(text):
        return re.sub(r"[\s_()\[\]（）]", "", unicodedata.normalize("NFKC", text).casefold())

    def number(text):
        try:
            return float(text)
        except ValueError:
            return math.nan

    def layout(row):
        # Only explicit spectral data are accepted. A peak/trend table, model
        # curve, residuals-only table or raw reference counts are not spectra.
        fields = list(map(key, row))
        xnames = {"波长", "波长nm", "λ", "λnm", "wavelength", "wavelengthnm", "nm", "x", "xnm"}
        if len(row) == 2 and all(math.isfinite(number(v)) for v in row):
            return 0, [1], False
        if kind == "pl" and len(row) == 5 and fields[0] == "原始行" and fields[1] == "波长nm":
            if fields[2].startswith("实测") and fields[3].startswith("高斯") and fields[4].startswith("残差"):
                return 1, [2], True
        if not row or fields[0] not in xnames:
            raise ValueError("找不到以 nm 表示的波长列。请勿选择峰参数、趋势、拟合曲线或残差表。")
        if kind == "pl" and len(row) > 1 and fields[1:] == ["y"+str(i) for i in range(1, len(row))]:
            return 0, list(range(1, len(row))), True
        if len(row) != 2:
            raise ValueError("请选择一列波长和一列实测数值，或使用 05 绘图包的 spectra-*.csv。")
        y = fields[1]
        accepted = {
            "t": {"t", "透射率", "透射率t", "透过率", "透过率t", "transmittance", "transmission", "y"},
            "r": {"r", "反射率", "反射率r", "reflectance", "reflection", "y"},
        }
        if kind == "pl":
            valid = re.fullmatch(r"(?:pl|实测|pl强度|发光强度|荧光强度|强度|intensity|plintensity|measured|y)"
                                 r"(?:counts?/s|counts?|cps|a\.?u\.?|1)?", y)
        else:
            valid = y.rstrip("%") in accepted[kind] or y in {"%", "百分比", "百分数"}
        if not valid:
            raise ValueError("Y 列与所选类型不符，请核对 CSV 表头及单位。")
        return 0, [1], True

    def read(encoding):
        with src.open("r", encoding=encoding, newline="") as stream:
            top = next((line for line in stream if line.strip()), "")
            stream.seek(0)
            sep = "\t" if "\t" in top else ";" if ";" in top and "," not in top else ","
            rows = csv.reader(stream, delimiter=sep, strict=True)
            first = next((r for r in rows if any(v.strip() for v in r)), [])
            colx, colys, has_header = layout(first)
            x, ys, counts = [], [[] for _ in colys], [0] * len(colys)
            for row in rows if has_header else chain([first], rows):
                if not any(v.strip() for v in row):
                    continue
                if len(row) != len(first):
                    raise ValueError("第 %d 行列数与首行不同。" % rows.line_num)
                wave = number(row[colx])
                if not math.isfinite(wave) or wave <= 0:
                    raise ValueError("第 %d 行波长无效。" % rows.line_num)
                x.append(wave)
                for j, col in enumerate(colys):
                    token = row[col].strip()
                    value = number(token)
                    if math.isfinite(value):
                        counts[j] += 1
                    elif token.casefold() not in ("", "na", "nan", "n/a", "--", "—"):
                        raise ValueError("第 %d 行第 %d 列的 Y 值无效。" % (rows.line_num, col + 1))
                    ys[j].append(value)
            if min(counts) < 2:
                raise ValueError("每条光谱至少需要两个有效数据点。")
            return x, ys, key(first[colys[0]]) if has_header else ""

    try:
        with src.open("rb") as f:
            utf16 = f.read(2) in (b"\xff\xfe", b"\xfe\xff")
        try:
            x, ys, intensity = read("utf-16" if utf16 else "utf-8-sig")
        except UnicodeDecodeError:
            if utf16:
                raise
            x, ys, intensity = read("gb18030")
    except (OSError, ValueError, csv.Error) as exc:
        op.messagebox("未导入数据。\n" + str(exc))
        return

    if kind == "pl" and intensity:
        if intensity.endswith(("counts/s", "count/s", "cps")):
            unit = "counts/s"
        elif intensity.endswith(("counts", "count")):
            unit = "counts"
        elif intensity.endswith(("a.u.", "au")):
            unit = "a.u."
        elif intensity in {"实测1", "强度1", "intensity1", "pl强度1", "plintensity1", "measured1"}:
            label, unit = "归一化 PL 强度", "1"
        info = src.with_name("package.json")
        if re.fullmatch(r"spectra-[1-9]\d*\.csv", src.name) and info.is_file():
            try:
                meta = json.loads(info.read_text(encoding="utf-8-sig"))
                grid = next(g for g in meta["grids"] if g["file"] == src.name)
                if meta.get("version") == 4 and len(grid["spectra"]) == len(ys):
                    if meta.get("normalized") is True:
                        label, unit = "归一化 PL 强度", "1"
                    elif meta.get("unit") in ("counts/s", "counts", "a.u.", "cps"):
                        unit = meta["unit"]
            except (ValueError, StopIteration, OSError, TypeError, AttributeError, KeyError):
                pass
    title = label + (" (" + unit + ")" if unit else "")
    summary = "%s\n%d 个波长点，%d 条光谱。" % (title, len(x), len(ys))
    if kind != "pl":
        summary += "\n请确认 Y 列已是百分数，不会自动乘以 100。"
    if len(ys) > 5:
        summary += "\n按列顺序渐变着色，图例标注 5 条代表曲线。"
    if not op.messagebox(summary + "\n在当前工程新增工作簿和图页？", True):
        return

    def style(layer, plots):
        count = len(plots)
        colors = ((41, 76, 165), (0, 128, 128), (194, 123, 21), (173, 40, 73))
        for j, plot in enumerate(plots):
            if count == 1:
                plot.color = {"t": "#007869", "r": "#2454AA", "pl": "#733DA6"}[kind]
            else:
                pos = 3 * j / (count - 1)
                i = min(2, int(pos))
                plot.color = tuple(round(a + (b-a)*(pos-i)) for a, b in zip(colors[i], colors[i+1]))
            plot.set_cmd("-wp 1" if count > 8 else "-wp 2.5")
        legend = layer.label("Legend")
        if not legend:
            return
        legend.show = count > 1
        if count > 1:
            selected = sorted({1 + round(k * (count-1) / 4) for k in range(5)})
            legend.text = "    ".join(rf"\l({n}) Y{n}" for n in selected)
            legend.set_int("fsize", 16)
            legend.set_int("background", 0)
            legend.set_int("attach", 2)
            y0, y1 = layer.ylim[:2]
            legend.set_float("x1", layer.xlim[0])
            legend.set_float("y1", y1 + .08 * (y1-y0))

    try:
        sheet = op.new_sheet(lname=label + "光谱数据")
        sheet.cols = len(ys) + 1
        sheet.from_list(0, x, lname="波长", units="nm", axis="X")
        for j, values in enumerate(ys, 1):
            yname = label if len(ys) == 1 else label + " Y" + str(j)
            sheet.from_list(j, values, lname=yname, units=unit, axis="Y")
        graph = op.new_graph(lname=label + "光谱")
        layer = graph[0]
        plots = [layer.add_plot(sheet, coly=j, colx=0, type="l") for j in range(1, len(ys) + 1)]
        layer.rescale()
        layer.axis("x").title = "波长 (nm)"
        layer.axis("y").title = title
    except Exception as exc:
        op.messagebox("绘图中断，请检查当前工程中已新增的内容。\n" + str(exc) + "\n" + manual)
        return

    result = ["已在当前工程创建工作簿和图页。"]
    try:
        style(layer, plots)
    except Exception as exc:
        result.append("当前模板不支持部分样式。" + str(exc))
    try:
        folder = Path(tempfile.mkdtemp(prefix="Optics_" + kind.upper() + "_", dir=str(src.parent)))
        for ext, options in [("png", {"width": 2400}), ("svg", {"ratio": 100})]:
            target = folder / ("spectrum." + ext)
            try:
                saved = graph.save_fig(str(target), replace=False, **options)
                if not saved or not target.is_file() or target.stat().st_size == 0:
                    raise RuntimeError("未生成有效文件。")
                result.append(str(target))
            except Exception as exc:
                result.append(ext.upper() + " 导出未完成，可在图页中手动导出。" + str(exc))
    except OSError as exc:
        result.append("无法在 CSV 旁新建文件夹，请手动导出图像。" + str(exc))
    result.append(manual)
    op.messagebox("\n".join(result))


_optics_plot_csv()
`;
}
