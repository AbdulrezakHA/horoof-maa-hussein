// المثبّت (Setup.exe): ملفات اللعبة مضمّنة فيه (payload.zip). يثبّت للمستخدم الحالي دون صلاحية مدير
// — كي يعمل زر التحديث — ويطلب الإذن مرة واحدة للجدار الناري وحده.
//   Setup.exe --silent --dir <مجلد> [--no-shortcuts] [--no-firewall] [--no-register]   (للاختبار)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    private sealed class Options
    {
        public string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Common.AppId);
        public bool Desktop = true, Shortcuts = true, Firewall = true, Register = true;
    }

    private static string Version { get { return Assembly.GetExecutingAssembly().GetName().Version.ToString(3); } }

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        var options = new Options();
        int at = Array.IndexOf(args, "--dir");
        if (at >= 0 && at + 1 < args.Length) options.Dir = Path.GetFullPath(args[at + 1]);
        options.Shortcuts = !args.Contains("--no-shortcuts");
        options.Firewall = !args.Contains("--no-firewall");
        options.Register = !args.Contains("--no-register");
        if (args.Contains("--silent"))
        {
            try { Install(options, null); return 0; }
            catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        }
        Application.Run(Window(options));
        return 0;
    }

    private static Form Window(Options options)
    {
        var form = new Form
        {
            Text = "تثبيت " + Common.AppName,
            ClientSize = new Size(480, 300),
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            RightToLeft = RightToLeft.Yes,
            RightToLeftLayout = true,
            Font = new Font("Segoe UI", 10f),
            AutoScaleDimensions = new SizeF(96f, 96f),
            AutoScaleMode = AutoScaleMode.Dpi,
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
        };
        var title = new Label { Text = Common.AppName, Font = new Font("Segoe UI", 18f, FontStyle.Bold), Bounds = new Rectangle(24, 18, 432, 44) };
        var text = new Label { Text = "سهرة ألعاب جماعية: الشاشة على هذا الكمبيوتر، والحَكَم واللاعبون من جوالاتهم.\nالإصدار " + Version, Bounds = new Rectangle(24, 66, 432, 56) };
        var desktop = new CheckBox { Text = "أيقونة على سطح المكتب", Checked = true, Bounds = new Rectangle(24, 132, 432, 28) };
        var firewall = new CheckBox { Text = "السماح للجوالات بالاتصال (يطلب ويندوز إذن المدير)", Checked = true, Bounds = new Rectangle(24, 162, 432, 28) };
        var progress = new ProgressBar { Bounds = new Rectangle(24, 200, 432, 18), Visible = false };
        var action = new Button { Text = "تثبيت", Bounds = new Rectangle(24, 236, 432, 44) };
        form.Controls.AddRange(new Control[] { title, text, desktop, firewall, progress, action });
        form.AcceptButton = action;

        bool done = false;
        action.Click += (s, e) =>
        {
            if (done)
            {
                Process.Start(Path.Combine(options.Dir, Common.ExeName));
                form.Close();
                return;
            }
            options.Desktop = desktop.Checked;
            options.Firewall = options.Firewall && firewall.Checked;
            action.Enabled = desktop.Enabled = firewall.Enabled = false;
            progress.Visible = true;
            action.Text = "جارٍ التثبيت…";
            var worker = new Thread(() =>
            {
                string warning = null;
                Exception failure = null;
                try { warning = Install(options, percent => form.BeginInvoke((Action)(() => progress.Value = percent))); }
                catch (Exception error) { failure = error; }
                form.BeginInvoke((Action)(() =>
                {
                    action.Enabled = true;
                    if (failure != null)
                    {
                        Common.Say("لم يكتمل التثبيت:\n" + failure.Message, MessageBoxIcon.Error);
                        desktop.Enabled = firewall.Enabled = true;
                        action.Text = "حاول مجدداً";
                        return;
                    }
                    done = true;
                    progress.Value = 100;
                    text.Text = "اكتمل التثبيت." + (warning == null ? "" : "\n" + warning);
                    action.Text = "تشغيل اللعبة";
                }));
            });
            worker.SetApartmentState(ApartmentState.STA); // إنشاء الاختصارات يحتاج STA
            worker.IsBackground = true;
            worker.Start();
        };
        return form;
    }

    private static string Install(Options options, Action<int> progress)
    {
        // التثبيت غير المسجَّل هو نسخة تجربة في مجلد آخر (release.mjs): لا تعيقها لعبة مفتوحة
        bool free;
        using (new Mutex(false, Common.RunningMutex, out free)) { }
        if (!free && options.Register) throw new Exception("اللعبة تعمل الآن — أغلقها ثم أعد المحاولة.");

        Directory.CreateDirectory(options.Dir);
        string root = Path.GetFullPath(options.Dir) + Path.DirectorySeparatorChar;
        var installed = Manifest(Path.Combine(options.Dir, "release.json")); // من تثبيت سابق، إن وُجد

        using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(payload, ZipArchiveMode.Read, false, Encoding.UTF8))
        {
            int count = 0;
            foreach (var entry in zip.Entries)
            {
                string name = entry.FullName.Replace('\\', '/');
                count++;
                if (name.EndsWith("/")) continue;
                string target = Path.GetFullPath(Path.Combine(options.Dir, name));
                if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Exception("ملف تثبيت غير صالح");
                if (IsUserContent(name) && File.Exists(target) && !Unchanged(target, name, installed)) continue; // عدّله صاحب الجهاز
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (var source = entry.Open())
                using (var file = File.Create(target))
                    source.CopyTo(file);
                if (progress != null) progress(count * 90 / zip.Entries.Count);
            }
        }

        string exe = Path.Combine(options.Dir, Common.ExeName);
        if (options.Shortcuts)
        {
            Common.CreateShortcut(Common.MenuShortcut, exe);
            if (options.Desktop) Common.CreateShortcut(Common.DesktopShortcut, exe);
        }
        if (options.Register)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(Common.UninstallKey))
            {
                key.SetValue("DisplayName", Common.AppName);
                key.SetValue("DisplayVersion", Version);
                key.SetValue("DisplayIcon", exe);
                key.SetValue("InstallLocation", options.Dir);
                key.SetValue("UninstallString", "\"" + exe + "\" --uninstall");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }
        if (options.Firewall && !AllowPhones(options.Dir))
            return "لم يُسمح للجوالات عبر الجدار الناري — اسمح للعبة إن سألك ويندوز.";
        return null;
    }

    private static bool AllowPhones(string dir)
    {
        try
        {
            string script = Path.Combine(dir, @"server\firewall.ps1");
            string node = Path.Combine(dir, @"runtime\node.exe");
            var info = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\" -NodeExe \"" + node + "\"")
            {
                Verb = "runas",
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            };
            using (var process = Process.Start(info))
            {
                process.WaitForExit();
                return process.ExitCode == 0;
            }
        }
        catch (System.ComponentModel.Win32Exception) { return false; } // رُفض الإذن
    }

    private static bool IsUserContent(string name)
    {
        return name.StartsWith("presets/") || name.StartsWith("public/sounds/") || name == "data/board.json" || name == "data/questions.json";
    }

    private static Dictionary<string, object> Manifest(string file)
    {
        try
        {
            var json = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
            return (Dictionary<string, object>)json["files"];
        }
        catch (Exception) { return new Dictionary<string, object>(); }
    }

    private static bool Unchanged(string file, string name, Dictionary<string, object> installed)
    {
        object hash;
        if (!installed.TryGetValue(name, out hash)) return false;
        using (var sha = SHA256.Create())
        using (var stream = File.OpenRead(file))
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant() == (string)hash;
    }
}
