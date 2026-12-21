using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

// 临时文件按用例分开。头部记录行数和出现过的判定，正文按原顺序存放四列数据。
public sealed class ReportRows : IDisposable
{
    static readonly string[] Results = { "none", "pass", "fail", "warn", "inconclusive", "error", "na" };
    readonly BinaryWriter writer;
    int count, mask;

    public static string PathFor(string dir, int index)
    {
        return Path.Combine(dir, "case-" + index + ".bin");
    }

    public ReportRows(Stream output)
    {
        writer = new BinaryWriter(output);
        writer.Write(-1);
        writer.Write(0);
    }

    public void Write(string result, string time, string ident, string title)
    {
        int code = Array.IndexOf(Results, result);
        if (code < 0) throw new InvalidDataException("Unknown step result: " + result);
        writer.Write((byte)code);
        writer.Write(time);
        writer.Write(XmlConvert.VerifyXmlChars(ident ?? ""));
        writer.Write(XmlConvert.VerifyXmlChars(title ?? ""));
        mask |= 1 << code;
        ++count;
    }

    public void Complete()
    {
        writer.Seek(0, SeekOrigin.Begin);
        writer.Write(count);
        writer.Write(mask);
    }

    public void Dispose() { writer.Dispose(); }

    static void Insert(XmlElement parent, XmlNode anchor, int code, string time, string ident, string title)
    {
        var step = parent.OwnerDocument.CreateElement("teststep");
        step.SetAttribute("result", Results[code]);
        step.SetAttribute("timestamp", time);
        step.SetAttribute("ident", ident);
        step.InnerText = title;
        parent.InsertBefore(step, anchor);
    }

    static string Key(string token, int index, int code)
    {
        return token + "_" + index + "_" + code + "_";
    }

    public static long Prepare(XmlDocument xml, string dir)
    {
        var cases = xml.SelectNodes("//testcase");
        long total = 0;
        for (int i = 0; i < cases.Count; ++i)
        {
            if (cases[i].SelectSingleNode(".//teststep") != null) continue;
            using (var reader = new BinaryReader(File.OpenRead(PathFor(dir, i))))
            {
                int n = reader.ReadInt32();
                if (n < 0) throw new InvalidDataException("Incomplete case " + i);
                total += n;
            }
        }
        if (total == 0) return 0;

        // 小报告直接使用完整 XML。大报告只让厂商样式表渲染每种判定的首行和跳转锚点。
        string token = total > 10000 ? Guid.NewGuid().ToString("N") : null;
        for (int i = 0; i < cases.Count; ++i)
        {
            var parent = (XmlElement)cases[i];
            if (parent.SelectSingleNode(".//teststep") != null) continue;
            var anchor = parent["verdict"];
            using (var reader = new BinaryReader(File.OpenRead(PathFor(dir, i))))
            {
                int n = reader.ReadInt32(), flags = reader.ReadInt32();
                if (token == null)
                {
                    for (int j = 0; j < n; ++j)
                        Insert(parent, anchor, reader.ReadByte(), reader.ReadString(), reader.ReadString(), reader.ReadString());
                    continue;
                }
                for (int code = 0; code < Results.Length; ++code)
                {
                    if ((flags & (1 << code)) == 0) continue;
                    string key = Key(token, i, code);
                    Insert(parent, anchor, code, key, key, key);
                }
            }
        }
        if (token != null) File.WriteAllText(Path.Combine(dir, "token"), token);
        xml.Save(Path.Combine(dir, "steps.xml"));
        return total;
    }

    // 仅解析本轮随机标记所在的厂商行，拒绝未知模板，避免发布占位符或错位数据。
    static string[] Template(string page, string token, string key, StreamWriter output, ref int pos)
    {
        int at = page.IndexOf(token, pos, StringComparison.Ordinal);
        if (at < 0 || String.CompareOrdinal(page, at, key, 0, key.Length) != 0)
            throw new InvalidDataException("Missing CANoe step row");
        int start = page.LastIndexOf("<tr", at, StringComparison.OrdinalIgnoreCase);
        int end = page.IndexOf("</tr>", at, StringComparison.OrdinalIgnoreCase);
        if (start < pos || end < 0) throw new InvalidDataException("Invalid CANoe row boundaries");
        output.Write(page.Substring(pos, start - pos));
        pos = end + 5;
        string row = Regex.Replace(page.Substring(start, pos - start), @">\s+<", "><");
        var cells = row.Split(new[] { key }, StringSplitOptions.None);
        if (cells.Length != 4) throw new InvalidDataException("Unexpected CANoe step columns");
        return cells;
    }

    static string Description(string text)
    {
        string encoded = WebUtility.HtmlEncode(text);
        // 与 onepage.xslt 一致，反斜线 n 表示换行，双反斜线保留字面量。
        if (!encoded.Contains(@"\n")) return encoded;
        return encoded.Replace(@"\\n", "\0").Replace(@"\n", "<br>").Replace("\0", @"\n");
    }

    // 每页独立压缩，浏览器只解压所选的几百行。页面编号和跳转位置都从零计。
    const int PageSize = 500;

    static void WritePages(BinaryReader reader, StreamWriter output, int index, int n,
                           int flags, string[][] templates)
    {
        string name = "canoe-steps-" + index;
        var targets = new StringBuilder();
        for (int start = 0; start < n; start += PageSize)
        {
            using (var data = new MemoryStream())
            {
                using (var zip = new GZipStream(data, CompressionLevel.Fastest, true))
                using (var page = new StreamWriter(zip, new UTF8Encoding(false)))
                {
                    int end = Math.Min(n, start + PageSize);
                    for (int j = start; j < end; ++j)
                    {
                        int code = reader.ReadByte();
                        var cells = templates[code];
                        if ((flags & (1 << code)) != 0)
                        {
                            // 概览跳转只指向该判定的第一步。原锚点留在常驻的导航行。
                            var id = Regex.Match(cells[0], @"\s+id=""([^""]+)""", RegexOptions.IgnoreCase);
                            if (id.Success)
                            {
                                targets.AppendFormat("<span id=\"{0}\" data-step=\"{1}\"></span>",
                                                     WebUtility.HtmlEncode(id.Groups[1].Value), j);
                                cells[0] = cells[0].Remove(id.Index, id.Length);
                            }
                            flags &= ~(1 << code);
                        }
                        page.Write(cells[0]);
                        page.Write(WebUtility.HtmlEncode(reader.ReadString()));
                        page.Write(cells[1]);
                        page.Write(WebUtility.HtmlEncode(reader.ReadString()));
                        page.Write(cells[2]);
                        page.Write(Description(reader.ReadString()));
                        page.WriteLine(cells[3]);
                    }
                }
                output.Write("<script type=\"application/octet-stream\" id=\"{0}-{1}\">", name, start / PageSize);
                output.Write(Convert.ToBase64String(data.GetBuffer(), 0, (int)data.Length));
                output.WriteLine("</script>");
            }
        }
        if (flags != 0 || reader.BaseStream.Position != reader.BaseStream.Length)
            throw new InvalidDataException("Corrupt case " + index);
        if (n == 0) return;
        output.Write("<tr id=\"{0}\" data-steps=\"{1}\" data-size=\"{2}\">", name, n, PageSize);
        output.Write("<td class=\"DefaultCell\" colspan=\"4\">");
        output.Write(targets);
        output.Write("<button type=\"button\" data-open>查看 {0} 条步骤</button>", n);
        output.Write("<noscript>请启用 JavaScript 查看步骤。</noscript></td></tr>");
    }

    public static long Merge(string dir, int caseCount)
    {
        string token = File.ReadAllText(Path.Combine(dir, "token"));
        string page = File.ReadAllText(Path.Combine(dir, "layout.html"), new UTF8Encoding(false, true));
        int pos = 0;
        long total = 0;
        using (var output = new StreamWriter(Path.Combine(dir, "complete.html"), false, new UTF8Encoding(false), 65536))
        {
            for (int i = 0; i < caseCount; ++i)
            {
                string path = PathFor(dir, i);
                if (!File.Exists(path)) continue;
                using (var reader = new BinaryReader(File.OpenRead(path)))
                {
                    int n = reader.ReadInt32(), flags = reader.ReadInt32();
                    var templates = new string[Results.Length][];
                    for (int code = 0; code < Results.Length; ++code)
                        if ((flags & (1 << code)) != 0)
                            templates[code] = Template(page, token, Key(token, i, code), output, ref pos);
                    WritePages(reader, output, i, n, flags, templates);
                    total += n;
                }
            }
            int end = page.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (end < pos || page.IndexOf(token, pos, StringComparison.Ordinal) >= 0)
                throw new InvalidDataException("Invalid or incomplete CANoe layout");
            output.Write(page.Substring(pos, end - pos));
            output.Write(File.ReadAllText(Path.Combine(dir, "report_pages.html")));
            output.Write(page.Substring(end));
        }
        return total;
    }
}
