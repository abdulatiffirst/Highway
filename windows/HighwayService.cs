// Служба Windows: запускает местный сервер Highway и следит, чтобы он работал.
using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Threading;

class HighwayService : ServiceBase
{
    public const string Name = "HighwayService";
    readonly object gate = new object();
    readonly ManualResetEvent stop = new ManualResetEvent(false);
    Process node;
    Thread worker;

    HighwayService() { ServiceName = Name; CanShutdown = true; CanStop = true; AutoLog = true; }

    static int Main(string[] args)
    {
        var s = new HighwayService();
        if (args.Length > 0 && args[0] == "--console")   // для проверки без установки: работает до закрытия ввода
        {
            s.Begin();
            Console.In.ReadToEnd();
            s.End();
            return 0;
        }
        Run(s);
        return 0;
    }
    protected override void OnStart(string[] args) { Begin(); }
    protected override void OnStop() { RequestAdditionalTime(20000); End(); }
    protected override void OnShutdown() { End(); }

    void Begin() { worker = new Thread(Loop) { IsBackground = true }; worker.Start(); }

    void Loop()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        int delay = 1000;
        while (!stop.WaitOne(0))
        {
            var started = DateTime.UtcNow;
            try
            {
                var psi = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"), "\"" + Path.Combine(root, "app", "server", "main.js") + "\"")
                { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, WorkingDirectory = Path.Combine(root, "app") };
                foreach (string k in new[] { "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS" }) psi.EnvironmentVariables.Remove(k);
                psi.EnvironmentVariables["HIGHWAY_SUPERVISED"] = "1";
                lock (gate)
                {
                    if (stop.WaitOne(0)) return;
                    node = Process.Start(psi);
                }
                node.WaitForExit();
            }
            catch (Exception e) { try { EventLog.WriteEntry("Highway: " + e.Message, EventLogEntryType.Error); } catch { } }
            // долго работал — перезапускаем сразу; падает подряд — ждём дольше
            delay = (DateTime.UtcNow - started).TotalSeconds > 60 ? 1000 : Math.Min(delay * 2, 30000);
            stop.WaitOne(delay);
        }
    }

    void End()
    {
        stop.Set();
        lock (gate)
        {
            if (node == null) return;
            try
            {
                node.StandardInput.Close();              // сервер сам закрывает базу и выходит
                if (!node.WaitForExit(12000)) node.Kill();
            }
            catch { }
        }
    }
}
