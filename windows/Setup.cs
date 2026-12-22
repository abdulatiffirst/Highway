// Установка и удаление Highway. Данные магазина (ProgramData\Highway) никогда не удаляются и не заменяются.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Setup
{
    const string Svc = "HighwayService", RegKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Highway";
    static readonly string Target = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Highway");
    static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Highway");
    static readonly string Desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "Highway.lnk");
    static readonly string Menu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "Highway.lnk");
    static readonly string LogFile = Path.Combine(Path.GetTempPath(), "highway-setup.log");
    static Action<string> report = delegate { };

    static void Log(string s) { try { File.AppendAllText(LogFile, DateTime.Now.ToString("s") + " " + s + Environment.NewLine); } catch { } }
    static void Step(string s) { Log(s); report(s); }

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = Array.IndexOf(args, "/S") >= 0;
#if UNINSTALL
        // программа удаляет собственную папку, поэтому работает из временной копии
        string self = Assembly.GetExecutingAssembly().Location;
        if (self.StartsWith(Target, StringComparison.OrdinalIgnoreCase))
        {
            string copy = Path.Combine(Path.GetTempPath(), "highway-uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(self, copy);
            using (var p = Process.Start(new ProcessStartInfo(copy, silent ? "/S" : "") { UseShellExecute = false })) return 0; // не ждём: пока этот файл запущен, папку удалить нельзя
        }
        Func<string> work = Uninstall;
        string title = "Удаление Highway", intro = "Программа Highway будет удалена с этого компьютера.\n\nВаши данные (товары, продажи, долги, резервные копии) останутся в папке\n" + Data + "\n\nЕсли установить Highway снова, всё появится на своих местах.", button = "Удалить";
#else
        Func<string> work = Install;
        bool update = Directory.Exists(Target);
        string title = update ? "Обновление Highway" : "Установка Highway", button = update ? "Обновить" : "Установить";
        string intro = update ? "На компьютере уже есть Highway. Программа будет обновлена до версии " + V() + ".\n\nВсе ваши данные сохранятся: товары, продажи, долги, деньги и настройки." :
            "Highway — учёт товаров, продаж и денег для магазина.\n\nПрограмма будет установлена на этот компьютер, а на рабочем столе появится значок Highway.\n\nИнтернет не нужен.";
        if (!Environment.Is64BitOperatingSystem || Environment.OSVersion.Version.Major < 6 || (string)Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "CurrentMajorVersionNumber", 0).ToString() == "0")
        {
            if (!silent) MessageBox.Show("Для Highway нужна 64-разрядная Windows 10 или Windows 11.", "Highway", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 2;
        }
#endif
        bool mine;
        using (new Mutex(true, "Global\\HighwaySetup", out mine))
        {
            if (!mine) return 3;
            if (silent) { string e = Guard(work); return e == null ? 0 : 1; }
            Application.EnableVisualStyles();
            Application.Run(new Window(title, intro, button, work));
        }
        return 0;
    }
    static string V() { var v = Assembly.GetExecutingAssembly().GetName().Version; return v.Major + "." + v.Minor + "." + v.Build; }
    // null — успех, иначе понятный текст ошибки
    static string Guard(Func<string> f) { try { return f(); } catch (Exception e) { Log(e.ToString()); return "Не получилось завершить. Перезагрузите компьютер и попробуйте ещё раз.\n\n" + e.Message + "\n\nПодробности: " + LogFile; } }

    class Window : Form
    {
        public Window(string title, string intro, string button, Func<string> work)
        {
            Text = title; ClientSize = new Size(560, 330); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; Font = new Font("Segoe UI", 11f); AutoScaleMode = AutoScaleMode.Dpi;
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }
            var h = new Label { Text = title, Font = new Font("Segoe UI", 17f), Location = new Point(24, 18), AutoSize = true };
            var t = new Label { Text = intro, Location = new Point(26, 66), Size = new Size(508, 178) };
            var bar = new ProgressBar { Style = ProgressBarStyle.Marquee, Location = new Point(28, 236), Size = new Size(504, 18), Visible = false };
            var go = new Button { Text = button, Location = new Point(392, 274), Size = new Size(140, 38) };
            var no = new Button { Text = "Отмена", Location = new Point(262, 274), Size = new Size(120, 38) };
            bool busy = false, done = false;
            no.Click += delegate { Close(); };
            FormClosing += (o, e) => { if (busy) e.Cancel = true; };
            go.Click += delegate
            {
                if (done) {
#if !UNINSTALL
                    // через проводник, чтобы программа не получила права администратора
                    Process.Start("explorer.exe", "\"" + Path.Combine(Target, "Highway.exe") + "\"");
#endif
                    Close(); return;
                }
                busy = true; go.Enabled = no.Enabled = false; bar.Visible = true;
                report = s => BeginInvoke((Action)(() => t.Text = s));
                new Thread(() =>
                {
                    string err = Guard(work);
                    BeginInvoke((Action)(() =>
                    {
                        busy = false; bar.Visible = false; go.Enabled = no.Enabled = true;
                        if (err != null) { h.Text = "Не получилось"; t.Text = err; go.Text = "Повторить"; no.Text = "Закрыть"; return; }
                        done = true; h.Text = "Готово"; no.Visible = false;
#if UNINSTALL
                        t.Text = "Highway удалён. Ваши данные сохранены в папке\n" + Data; go.Text = "Закрыть";
#else
                        t.Text = "Highway установлен.\n\nЗначок программы — на рабочем столе."; go.Text = "Открыть Highway";
#endif
                    }));
                }) { IsBackground = true }.Start();
            };
            AcceptButton = go;
            Controls.AddRange(new Control[] { h, t, bar, no, go });
        }
    }

    static int Run(string exe, string a, bool must)
    {
        var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, exe), a) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
        using (var p = Process.Start(psi))
        {
            string o = p.StandardOutput.ReadToEnd(); p.WaitForExit();
            Log(exe + " " + a + " => " + p.ExitCode);
            if (must && p.ExitCode != 0) throw new Exception(exe + ": " + p.ExitCode + " " + o.Trim());
            return p.ExitCode;
        }
    }
    static bool ServiceExists() { foreach (var s in ServiceController.GetServices()) if (s.ServiceName == Svc) return true; return false; }
    static void StopService()
    {
        if (!ServiceExists()) return;
        using (var s = new ServiceController(Svc))
        {
            if (s.Status != ServiceControllerStatus.Stopped) { try { s.Stop(); } catch (InvalidOperationException) { } s.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(40)); }
        }
        Thread.Sleep(700);
    }
    static void Retry(Action a) { for (int i = 0; ; i++) { try { a(); return; } catch (Exception) { if (i >= 20) throw; Thread.Sleep(500); } } }
    static void Remove(string dir) { if (Directory.Exists(dir)) Retry(() => Directory.Delete(dir, true)); }

#if UNINSTALL
    static string Uninstall()
    {
        Step("Останавливаю программу…");
        StopService();
        if (ServiceExists()) Run("sc.exe", "delete " + Svc, true);
        Step("Удаляю файлы программы…");
        foreach (string f in new[] { Desktop, Menu }) if (File.Exists(f)) File.Delete(f);
        Remove(Target);
        Registry.LocalMachine.DeleteSubKeyTree(RegKey, false);
        return null;
    }
#else
    static bool Healthy(string need)
    {
        try
        {
            var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:38417/api/health"); r.Proxy = null; r.Timeout = 1500;
            using (var a = r.GetResponse()) using (var s = new StreamReader(a.GetResponseStream())) { string x = s.ReadToEnd(); return x.Contains("\"app\":\"highway\"") && x.Contains(need) && !x.Contains("starting"); }
        }
        catch { return false; }
    }
    static void CreateLink(string file)
    {
        dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic l = sh.CreateShortcut(file);
        l.TargetPath = Path.Combine(Target, "Highway.exe"); l.WorkingDirectory = Target; l.IconLocation = Path.Combine(Target, "Highway.exe") + ",0"; l.Description = "Учёт товаров, продаж и денег";
        l.Save();
    }
    static void StartAndCheck()
    {
        using (var s = new ServiceController(Svc)) { if (s.Status != ServiceControllerStatus.Running) { s.Start(); s.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(40)); } }
        for (int i = 0; i < 60; i++) { if (Healthy("\"version\":\"" + V() + "\"")) return; Thread.Sleep(1000); }
        throw new Exception("Служба Highway не ответила.");
    }

    static string Install()
    {
        string fresh = Target + ".new", old = Target + ".old";
        // прошлое обновление прервалось между переименованиями
        if (!Directory.Exists(Target) && Directory.Exists(old)) Directory.Move(old, Target);
        Step("Копирую файлы программы…");
        Remove(fresh);
        using (var z = new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"), ZipArchiveMode.Read)) z.ExtractToDirectory(fresh);

        Step("Готовлю место для данных…");
        PrepareData();

        Step("Останавливаю прежнюю версию…");
        StopService();
        BackupClosedDatabase();
        Remove(old);
        bool had = Directory.Exists(Target);
        if (had) Retry(() => Directory.Move(Target, old));
        try
        {
            Retry(() => Directory.Move(fresh, Target));
            Step("Настраиваю автоматический запуск…");
            RegisterService();
            Step("Запускаю Highway…");
            StartAndCheck();
        }
        catch
        {
            if (had)
            {
                Log("Возврат прежней версии");
                try { StopService(); Remove(Target); Directory.Move(old, Target); using (var s = new ServiceController(Svc)) s.Start(); } catch (Exception e) { Log(e.ToString()); }
            }
            throw;
        }
        Step("Создаю значок на рабочем столе…");
        CreateLink(Desktop); CreateLink(Menu);
        using (var k = Registry.LocalMachine.CreateSubKey(RegKey))
        {
            k.SetValue("DisplayName", "Highway"); k.SetValue("DisplayVersion", V()); k.SetValue("Publisher", "Highway"); k.SetValue("DisplayIcon", Path.Combine(Target, "Highway.exe"));
            k.SetValue("InstallLocation", Target); k.SetValue("UninstallString", "\"" + Path.Combine(Target, "Uninstall.exe") + "\""); k.SetValue("QuietUninstallString", "\"" + Path.Combine(Target, "Uninstall.exe") + "\" /S");
            k.SetValue("NoModify", 1); k.SetValue("NoRepair", 1); k.SetValue("EstimatedSize", 100000);
        }
        try { Remove(old); } catch (Exception e) { Log(e.Message); }
        Log("Готово");
        return null;
    }
    static void PrepareData()
    {
        // Менять данные может только служба (и администратор) — случайно стереть их из проводника нельзя.
        Directory.CreateDirectory(Data);
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(true, false);
        var inh = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        Action<WellKnownSidType, FileSystemRights> allow = (sid, rights) => acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid, null), rights, inh, PropagationFlags.None, AccessControlType.Allow));
        allow(WellKnownSidType.LocalSystemSid, FileSystemRights.FullControl);
        allow(WellKnownSidType.BuiltinAdministratorsSid, FileSystemRights.FullControl);
        allow(WellKnownSidType.LocalServiceSid, FileSystemRights.Modify);
        allow(WellKnownSidType.BuiltinUsersSid, FileSystemRights.ReadAndExecute);
        Directory.SetAccessControl(Data, acl);
    }
    static void BackupClosedDatabase()
    {
        string db = Path.Combine(Data, "highway.db"), wal = db + "-wal";
        if (!File.Exists(db) || (File.Exists(wal) && new FileInfo(wal).Length > 0)) return;
        string dir = Path.Combine(Data, "backups");
        Directory.CreateDirectory(dir);
        File.Copy(db, Path.Combine(dir, "highway_update_" + DateTime.Now.ToString("yyyy-MM-dd_HH-mm-ss") + ".db"), true);
    }
    static void RegisterService()
    {
        string bin = "\"\\\"" + Path.Combine(Target, "HighwayService.exe") + "\\\"\"";
        string common = " binPath= " + bin + " start= auto obj= \"NT AUTHORITY\\LocalService\" DisplayName= \"Highway\"";
        Run("sc.exe", (ServiceExists() ? "config " : "create ") + Svc + common, true);
        Run("sc.exe", "description " + Svc + " \"Местная служба программы Highway: хранит данные магазина на этом компьютере.\"", false);
        Run("sc.exe", "failure " + Svc + " reset= 86400 actions= restart/3000/restart/10000/restart/30000", false);
        // обычному пользователю разрешено только запустить остановленную службу
        Run("sc.exe", "sdset " + Svc + " D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;CCLCSWRPLOCRRC;;;IU)(A;;CCLCSWLOCRRC;;;SU)", false);
    }
#endif
}
