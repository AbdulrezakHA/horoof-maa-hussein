// مشغّل اللعبة (Horoof.exe): يشغّل الخادم بلا نافذة سوداء، ويفتح الشاشة الكبيرة في نافذة مستقلة،
// ويوقف كل شيء عند إغلاقها.  Horoof.exe [خيارات الخادم]   |   Horoof.exe --uninstall
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    private static string PortFile { get { return Path.Combine(Root, @"data\active-port.txt"); } }
    private static string LogFile { get { return Path.Combine(Root, @"data\server.log"); } }
    private static readonly object LogLock = new object();

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        if (args.Length > 0 && args[0] == "--uninstall") return Uninstall(args.Contains("--silent"));

        bool first;
        using (var mutex = new Mutex(true, Common.RunningMutex, out first))
        {
            try
            {
                if (!first)
                {
                    // اللعبة تعمل: نفتح نافذة أخرى على خادمها (قد يكون ما زال يبدأ)
                    int running = WaitForServer(null, 20);
                    if (running > 0) OpenWindow(running);
                    return 0;
                }
                return Run(args);
            }
            catch (Exception error)
            {
                Common.Say("تعذّر تشغيل اللعبة:\n" + error.Message, MessageBoxIcon.Error);
                return 1;
            }
        }
    }

    private static int Run(string[] args)
    {
        // خادم يعمل من قبل (من ملف ‎.bat مثلاً): نفتح نافذته فقط
        int existing = HealthyPort();
        if (existing > 0)
        {
            OpenWindow(existing);
            return 0;
        }
        Directory.CreateDirectory(Path.Combine(Root, "data"));
        File.Delete(PortFile);
        File.Delete(LogFile);

        using (var job = new KillOnClose())
        using (var server = StartServer(args))
        {
            job.Add(server);
            int port = WaitForServer(server, 60);
            if (port == 0) throw new Exception("لم يبدأ الخادم. التفاصيل في:\n" + LogFile);

            Process window = OpenWindow(port);
            if (window == null)
            {
                // لا Edge ولا Chrome: المتصفح الافتراضي، ونافذة صغيرة إغلاقها يوقف اللعبة
                Application.Run(StopForm(port));
                return 0;
            }
            // نعدّ النوافذ الظاهرة لا العمليات: Edge قد يبقى حياً مخفياً بعد إغلاق آخر نافذة
            bool seen = false;
            int missing = 0;
            while (missing < (seen ? 5 : 60)) // مهلة أطول لظهور النافذة الأولى
            {
                if (server.HasExited) throw new Exception("توقّفت اللعبة فجأة. التفاصيل في:\n" + LogFile);
                Thread.Sleep(1000);
                if (HasVisibleWindow(GameBrowsers())) { seen = true; missing = 0; }
                else missing++;
            }
            CloseHiddenBrowser();
            return 0;
        } // إغلاق الـ job يوقف الخادم وكل ما شغّله
    }

    private static Process StartServer(string[] extra)
    {
        string node = Path.Combine(Root, @"runtime\node.exe");
        if (!File.Exists(node)) throw new Exception("ملفات اللعبة ناقصة — أعد تثبيتها.");
        var arguments = new List<string> { @"server\run.js" };
        if (!extra.Contains("--port")) arguments.AddRange(new[] { "--port", "3000" });
        arguments.AddRange(extra);
        var info = new ProcessStartInfo(node, string.Join(" ", arguments.Select(a => "\"" + a + "\"")))
        {
            WorkingDirectory = Root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        var process = new Process { StartInfo = info };
        process.OutputDataReceived += (s, e) => Log(e.Data);
        process.ErrorDataReceived += (s, e) => Log(e.Data);
        process.Start();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        return process;
    }

    private static void Log(string line)
    {
        if (line == null) return;
        lock (LogLock)
        {
            try { File.AppendAllText(LogFile, line + Environment.NewLine, Encoding.UTF8); }
            catch (IOException) { }
        }
    }

    /// <summary>المنفذ الذي تجيب عليه لعبتنا الآن، أو صفر.</summary>
    private static int HealthyPort()
    {
        try
        {
            int port = int.Parse(File.ReadAllText(PortFile).Trim());
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
            request.Proxy = null;
            request.Timeout = 1500;
            using (var response = request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream()))
                return reader.ReadToEnd().Contains("horoof-maa-hussein") ? port : 0;
        }
        catch (Exception) { return 0; }
    }

    private static int WaitForServer(Process server, int seconds)
    {
        for (int i = 0; i < seconds * 4; i++)
        {
            int port = HealthyPort();
            if (port > 0) return port;
            if (server != null && server.HasExited) break;
            Thread.Sleep(250);
        }
        return 0;
    }

    /* ---------------- النافذة: وضع التطبيق في Edge (أو Chrome) بملف تعريف خاص ---------------- */

    private static string ProfileDir
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Common.AppId, "app-window"); }
    }

    private static string FindBrowser()
    {
        var bases = new[]
        {
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
            Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        };
        var apps = new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" };
        return apps.SelectMany(app => bases.Where(b => !string.IsNullOrEmpty(b)).Select(b => Path.Combine(b, app))).FirstOrDefault(File.Exists);
    }

    private static Process OpenWindow(int port)
    {
        string url = "http://127.0.0.1:" + port + "/screen";
        string browser = FindBrowser();
        if (browser == null)
        {
            Process.Start(url);
            return null;
        }
        Directory.CreateDirectory(ProfileDir);
        string arguments = "--app=" + url + " --user-data-dir=\"" + ProfileDir + "\""
            + " --start-maximized --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check"
            + " --disable-features=Translate,msEdgeStartupBoost --disable-background-mode --disable-session-crashed-bubble";
        return Process.Start(new ProcessStartInfo(browser, arguments) { UseShellExecute = false });
    }

    /// <summary>عمليات المتصفح الرئيسية التي تعمل بملف تعريف اللعبة (قد يسلّم المتصفح الفتح لعملية أخرى).</summary>
    private static HashSet<int> GameBrowsers()
    {
        var found = new HashSet<int>();
        string query = "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='msedge.exe' OR Name='chrome.exe'";
        using (var search = new ManagementObjectSearcher(query))
            foreach (ManagementBaseObject process in search.Get())
            {
                string line = process["CommandLine"] as string;
                if (line != null && line.Contains(ProfileDir) && !line.Contains("--type=")) found.Add(Convert.ToInt32(process["ProcessId"]));
            }
        return found;
    }

    private delegate bool WindowVisitor(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    /// <summary>هل لإحدى هذه العمليات نافذة ظاهرة (ولو مصغّرة)؟</summary>
    private static bool HasVisibleWindow(HashSet<int> processes)
    {
        bool visible = false;
        EnumWindows((window, parameter) =>
        {
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            visible = processes.Contains((int)owner) && IsWindowVisible(window) && GetWindowTextLength(window) > 0;
            return !visible;
        }, IntPtr.Zero);
        return visible;
    }

    /// <summary>ينهي متصفح اللعبة الباقي بلا نوافذ (ملف تعريفها وحده، لا متصفح المستخدم).</summary>
    private static void CloseHiddenBrowser()
    {
        foreach (int id in GameBrowsers())
        {
            try { Process.GetProcessById(id).Kill(); }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
    }

    private static Form StopForm(int port)
    {
        var form = new Form { Text = Common.AppName, ClientSize = new Size(420, 130), StartPosition = FormStartPosition.CenterScreen, RightToLeft = RightToLeft.Yes, RightToLeftLayout = true, Font = new Font("Segoe UI", 10f), FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false };
        var label = new Label { Text = "اللعبة تعمل في المتصفح.\nأغلق هذه النافذة لإيقافها.", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
        var open = new Button { Text = "فتح الشاشة", Dock = DockStyle.Bottom, Height = 40 };
        open.Click += (s, e) => Process.Start("http://127.0.0.1:" + port + "/screen");
        form.Controls.Add(label);
        form.Controls.Add(open);
        return form;
    }

    /* ---------------- إلغاء التثبيت ---------------- */

    private static int Uninstall(bool silent)
    {
        bool running;
        using (new Mutex(false, Common.RunningMutex, out running)) { running = !running; }
        if (running)
        {
            if (!silent) Common.Say("أغلق اللعبة أولاً ثم أعد المحاولة.", MessageBoxIcon.Warning);
            return 1;
        }
        if (!silent && !Common.Ask("إزالة «" + Common.AppName + "» من هذا الكمبيوتر؟")) return 0;
        bool removeQuestions = !silent && Common.Ask("هل تحذف أسئلتك وكلماتك أيضاً؟\n«لا» تبقيها في مجلد presets.");

        // نمسح الاختصارات وسجلّ البرامج فقط إن كانا يخصّان هذا المجلد
        using (var key = Registry.CurrentUser.OpenSubKey(Common.UninstallKey))
        {
            if (key != null && string.Equals(key.GetValue("InstallLocation") as string, Root, StringComparison.OrdinalIgnoreCase))
            {
                File.Delete(Common.DesktopShortcut);
                File.Delete(Common.MenuShortcut);
                Registry.CurrentUser.DeleteSubKeyTree(Common.UninstallKey, false);
                try { Directory.Delete(ProfileDir, true); } // ملف تعريف نافذة اللعبة
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        // الملف التنفيذي لا يحذف نفسه وهو يعمل: أمر مؤجّل يحذف المجلد بعد خروجنا
        var targets = new List<string>();
        foreach (var entry in Directory.GetFileSystemEntries(Root))
            if (removeQuestions || !string.Equals(Path.GetFileName(entry), "presets", StringComparison.OrdinalIgnoreCase))
                targets.Add(Directory.Exists(entry) ? "rmdir /s /q \"" + entry + "\"" : "del /f /q \"" + entry + "\"");
        if (removeQuestions) targets.Add("rmdir \"" + Root + "\"");
        if (!silent) Common.Say("أُزيلت اللعبة.", MessageBoxIcon.Information);
        Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & " + string.Join(" & ", targets))
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = Path.GetTempPath(),
        });
        return 0;
    }

    /* ---------------- Job Object: لا تبقى عمليات يتيمة ---------------- */

    private sealed class KillOnClose : IDisposable
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct Basic { public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinSet, MaxSet; public uint ActiveLimit; public UIntPtr Affinity; public uint Priority, Scheduling; }
        [StructLayout(LayoutKind.Sequential)]
        private struct Extended { public Basic Limits; public ulong R1, R2, R3, R4, R5, R6; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }

        [DllImport("kernel32.dll")] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll")] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Extended info, int length);
        [DllImport("kernel32.dll")] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

        private readonly IntPtr handle;

        public KillOnClose()
        {
            handle = CreateJobObject(IntPtr.Zero, null);
            var info = new Extended();
            info.Limits.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            SetInformationJobObject(handle, 9, ref info, Marshal.SizeOf(typeof(Extended)));
        }

        public void Add(Process process) { AssignProcessToJobObject(handle, process.Handle); }
        public void Dispose() { CloseHandle(handle); }
    }
}
