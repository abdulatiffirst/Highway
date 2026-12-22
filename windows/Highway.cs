// Ярлык «Highway»: дожидается службы и открывает программу в отдельном окне браузера.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Launcher
{
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);

    static readonly string Port = Environment.GetEnvironmentVariable("HIGHWAY_PORT") ?? "38417";
    static string Url { get { return "http://127.0.0.1:" + Port + "/"; } }

    public static bool Healthy()
    {
        try
        {
            var r = (HttpWebRequest)WebRequest.Create(Url + "api/health");
            r.Proxy = null; r.Timeout = 1500;
            using (var a = r.GetResponse())
            using (var s = new StreamReader(a.GetResponseStream())) return s.ReadToEnd().Contains("\"app\":\"highway\"");
        }
        catch { return false; }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--which") { Console.WriteLine(string.Join("\n", Browsers().ToArray())); return 0; }
        bool first;
        using (new Mutex(true, "Local\\HighwayLauncher", out first))
        {
            if (!first) return 0;
            Application.EnableVisualStyles();
            if (!Healthy() && !WaitForService())
            {
                MessageBox.Show("Программа не смогла запуститься.\n\nПерезагрузите компьютер и откройте Highway ещё раз. Если не поможет, запустите установку Highway повторно: ваши данные сохранятся.",
                    "Highway", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
            if (ActivateExisting()) return 0;
            Open();
            Thread.Sleep(1500);   // защита от двойного щелчка
        }
        return 0;
    }

    static bool WaitForService()
    {
        try { using (var s = new ServiceController("HighwayService")) if (s.Status == ServiceControllerStatus.Stopped) s.Start(); } catch { }
        bool ok = false;
        using (var f = new Form { Text = "Highway", ClientSize = new Size(380, 110), FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false, Font = new Font("Segoe UI", 12f) })
        {
            f.Controls.Add(new Label { Text = "Highway запускается, подождите…", AutoSize = true, Location = new Point(20, 20) });
            f.Controls.Add(new ProgressBar { Style = ProgressBarStyle.Marquee, Location = new Point(24, 62), Size = new Size(332, 20) });
            var t = new Thread(() =>
            {
                for (int i = 0; i < 60 && !ok; i++) { ok = Healthy(); if (!ok) Thread.Sleep(1000); }
                try { f.BeginInvoke((Action)f.Close); } catch { }
            }) { IsBackground = true };
            f.Shown += delegate { t.Start(); };
            f.ShowDialog();
        }
        return ok || Healthy();
    }

    static bool ActivateExisting()
    {
        string exe = null;
        foreach (string b in Browsers()) { exe = Path.GetFileNameWithoutExtension(b); break; }
        if (exe == null) return false;
        foreach (Process p in Process.GetProcessesByName(exe))
        {
            // окно программы называется ровно «Highway»; обычные вкладки браузера называются длиннее
            if (p.MainWindowHandle == IntPtr.Zero || p.MainWindowTitle != "Highway") continue;
            if (IsIconic(p.MainWindowHandle)) ShowWindow(p.MainWindowHandle, 9);
            SetForegroundWindow(p.MainWindowHandle);
            return true;
        }
        return false;
    }

    static List<string> Browsers()
    {
        var found = new List<string>();
        foreach (string exe in new[] { "msedge.exe", "chrome.exe", "brave.exe" })
            foreach (var root in new[] { Registry.CurrentUser, Registry.LocalMachine })
                using (var k = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                    Add(found, k == null ? null : k.GetValue("") as string);
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach (string d in new[] { pf86, pf, local })
            foreach (string p in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe", @"BraveSoftware\Brave-Browser\Application\brave.exe" }) Add(found, Path.Combine(d, p));
        Add(found, Path.Combine(local, @"Programs\Opera\opera.exe"));
        Add(found, Path.Combine(pf, @"Opera\opera.exe"));
        return found;
    }
    static void Add(List<string> l, string p)
    {
        if (string.IsNullOrEmpty(p)) return;
        p = p.Trim('"');
        if (File.Exists(p) && !l.Exists(x => string.Equals(x, p, StringComparison.OrdinalIgnoreCase))) l.Add(p);
    }

    static void Open()
    {
        // Отдельный профиль: окно не зависит от обычного браузера. Данные магазина в браузере не хранятся.
        string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Highway", "Window");
        foreach (string b in Browsers())
        {
            try
            {
                Directory.CreateDirectory(profile);
                Process.Start(new ProcessStartInfo(b, "--app=" + Url + " --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --lang=ru --start-maximized") { UseShellExecute = false });
                return;
            }
            catch { }
        }
        Process.Start(Url);
    }
}
