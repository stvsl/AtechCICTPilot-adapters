using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Xml;
using Vector.ReportViewer.DataApi;

// DataApi 对象只在打开报告的线程上使用。
public static class ReportSteps
{
    static void Cases(IExecutedElement node, List<TestCase> cases)
    {
        foreach (var child in node.TreeChildren)
        {
            if (child.IsSkipped) continue;
            if (child is TestCase) cases.Add((TestCase)child);
            else Cases(child, cases);
        }
    }

    static void Visit(IExecutedElement node, ReportRows rows)
    {
        foreach (var child in node.Children)
        {
            if (child is TestCase) continue;
            var step = child as TestStep;
            if (step == null)
            {
                Visit(child, rows);
                continue;
            }
            // DataApi 规定 TestStep 是叶节点。不要再为每一步枚举空集合。
            string result;
            switch (step.Verdict)
            {
                case Verdict.None: result = "none"; break;
                case Verdict.Pass: result = "pass"; break;
                case Verdict.Fail: result = "fail"; break;
                case Verdict.Warning: result = "warn"; break;
                case Verdict.Inconclusive: result = "inconclusive"; break;
                case Verdict.Error: result = "error"; break;
                case Verdict.Undefined: result = "na"; break;
                default: throw new InvalidDataException("Unknown step verdict: " + step.Verdict);
            }
            rows.Write(result, step.BeginTime.Seconds, step.Ident, step.Title);
        }
    }

    static double Seconds(ReportTime time)
    {
        return Double.Parse(time.Seconds, CultureInfo.InvariantCulture);
    }

    public static void Extract(TestReport report, XmlNodeList xml, string dir)
    {
        var cases = new List<TestCase>();
        Cases(report, cases);
        if (cases.Count != xml.Count)
            throw new InvalidDataException("Test case count mismatch: native=" + cases.Count + ", XML=" + xml.Count);

        for (int i = 0; i < cases.Count; ++i)
        {
            var element = (XmlElement)xml[i];
            if (element.SelectSingleNode(".//teststep") != null) continue;
            double timestamp;
            var title = element["title"];
            if (title == null || title.InnerText != cases[i].Title ||
                !Double.TryParse(element.GetAttribute("timestamp"), NumberStyles.Float,
                                 CultureInfo.InvariantCulture, out timestamp) ||
                !(Math.Abs(timestamp - Seconds(cases[i].BeginTime)) <= 0.00001))
                throw new InvalidDataException("Test case identity mismatch at index " + i);
            using (var rows = new ReportRows(File.Create(ReportRows.PathFor(dir, i))))
            {
                Visit(cases[i], rows);
                rows.Complete();
            }
        }
    }
}
