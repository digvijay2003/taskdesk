// TaskdeskSetup.exe: the Windows download. A small starter around Squirrel's Setup.exe (embedded as the resource
// SquirrelSetup.exe; scripts/build-desktop.mjs --installer builds and signs both). Squirrel's own Setup.exe, started
// while Dreamshift is installed, ends the running app, deletes %LOCALAPPDATA%\taskdesk and installs again ("burning it to
// the ground", Squirrel.Windows src/Update/Program.cs Install); two of them at once delete each other's files and end
// with "Installation has failed". This starter decides first:
//
//   - Another Dreamshift setup runs (a named mutex of this Windows sign-in): "Dreamshift is already being installed"
//     (with --silent: wait until it is done, then go on below).
//   - Dreamshift is installed (Squirrel's uninstall entry in HKCU, Update.exe and an app-<version>\Taskdesk.exe, no
//     .dead mark): it asks "already installed: install anew?". Yes: Squirrel's setup installs it anew (a repair; the
//     settings in %APPDATA%\Taskdesk stay). No: the installed app starts (or comes to the front) with --update-now:
//     it looks for a newer version and installs it (electron/main.cjs); when it does not come up within 20 s, the
//     starter offers the new install once more. It never ends without a word.
//     What an uninstall through Windows leaves behind (Update.exe, maybe an app folder, the .dead mark, no uninstall
//     entry) is not an install: Squirrel's setup installs as on a new computer and clears it away.
//     With --silent (winget, scripted installs): nothing to do when the installed version is this one or newer; an
//     older one is updated by Squirrel's setup as before.
//   - Else: Squirrel's setup installs Dreamshift, with the same arguments.
//
// Built with the .NET Framework's csc.exe (Squirrel needs .NET Framework 4.6.2 anyway). No third-party code.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

static class DreamshiftSetup
{
    const string AppFolder = "taskdesk"; // Squirrel's package id: %LOCALAPPDATA%\taskdesk
    const string Exe = "Taskdesk.exe";

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);
    const uint MB_ICONINFORMATION = 0x40;
    const uint MB_SETFOREGROUND = 0x10000;
    const uint MB_YESNO = 0x4;
    const uint MB_ICONWARNING = 0x30;
    const int IDYES = 6;

    static bool German()
    {
        return CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "de";
    }

    static void Tell(string de, string en)
    {
        MessageBoxW(IntPtr.Zero, German() ? de : en, "Dreamshift", MB_ICONINFORMATION | MB_SETFOREGROUND);
    }

    static bool Ask(string de, string en)
    {
        return MessageBoxW(IntPtr.Zero, German() ? de : en, "Dreamshift", MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND) == IDYES;
    }

    /// <summary>A Taskdesk.exe out of this install folder runs (the app itself, or the one a second start went to).</summary>
    static bool AppRuns(string root)
    {
        string prefix = Path.GetFullPath(root).TrimEnd('\\') + "\\";
        foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(Exe)))
        {
            try
            {
                string file = p.MainModule.FileName;
                if (file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return true;
            }
            catch (Exception) { return true; } // path not readable: better "it runs" than a needless new install
            finally { p.Dispose(); }
        }
        return false;
    }

    /// <summary>Waits up to `seconds` for a Taskdesk.exe of the install to run.</summary>
    static bool WaitForApp(string root, int seconds)
    {
        for (int i = 0; i < seconds * 2; i++)
        {
            if (AppRuns(root)) return true;
            Thread.Sleep(500);
        }
        return false;
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = args.Any(a => a == "--silent" || a == "-s");
        bool owned;
        // Local\: one per Windows sign-in, like the install (per person, no admin).
        using (var mutex = new Mutex(true, @"Local\Taskdesk.Setup", out owned))
        {
            if (!owned)
            {
                if (!silent)
                {
                    Tell("Dreamshift wird gerade schon installiert. Warte kurz, das andere Setup-Fenster macht es fertig.",
                         "Dreamshift is already being installed. Give it a moment: the other setup finishes it.");
                    return 0;
                }
                try
                {
                    if (!mutex.WaitOne(TimeSpan.FromMinutes(15))) return 1;
                }
                catch (AbandonedMutexException) { } // the other setup ended without releasing it: ours now
            }
            try
            {
                return Run(args, silent);
            }
            finally
            {
                mutex.ReleaseMutex();
            }
        }
    }

    static int Run(string[] args, bool silent)
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), AppFolder);
        string update = Path.Combine(root, "Update.exe");
        Version installed = InstalledVersion(root);
        Version ours = Version.Parse(SetupInfo.Version);

        if (installed != null && File.Exists(update))
        {
            if (silent)
            {
                if (installed >= ours) return 0;
                return RunSquirrel(args);
            }
            // Never end without a word: ask first, as an installer would ("already installed: install anew?").
            if (Ask("Dreamshift ist schon installiert (Version " + installed + ").\n\n" +
                    "Neu installieren? Das repariert die Installation, deine Einstellungen bleiben.\n\n" +
                    "Nein startet einfach Dreamshift.",
                    "Dreamshift is already installed (version " + installed + ").\n\n" +
                    "Install it anew? That repairs the install, your settings stay.\n\n" +
                    "No just starts Dreamshift."))
                return RunSquirrel(args);
            // The installed app (or the running one, which gets this start as its second instance) looks for a newer
            // version at once and shows it in its window.
            bool started = false;
            try
            {
                var psi = new ProcessStartInfo(update, "--processStart \"" + Exe + "\" --process-start-args \"--update-now\"");
                psi.UseShellExecute = false;
                Process.Start(psi);
                started = WaitForApp(root, 20);
            }
            catch (Exception) { }
            if (started) return 0;
            if (Ask("Dreamshift startet nicht. Jetzt neu installieren? Deine Einstellungen bleiben.",
                    "Dreamshift does not start. Install it anew now? Your settings stay."))
                return RunSquirrel(args);
            return 0;
        }
        return RunSquirrel(args);
    }

    /// <summary>The newest app-&lt;version&gt;\Taskdesk.exe under the install folder, else null.</summary>
    static Version InstalledVersion(string root)
    {
        if (!Directory.Exists(root)) return null;
        // Uninstalled through Windows: Squirrel removed its uninstall entry and left a .dead mark for what it could not
        // delete. That is no install, whatever files are still there.
        if (File.Exists(Path.Combine(root, ".dead")) || !Registered()) return null;
        Version best = null;
        foreach (string dir in Directory.GetDirectories(root, "app-*"))
        {
            Version v;
            string name = Path.GetFileName(dir).Substring("app-".Length);
            int dash = name.IndexOf('-'); // a prerelease suffix: compare the numbers
            if (dash >= 0) name = name.Substring(0, dash);
            if (!Version.TryParse(name, out v)) continue;
            if (!File.Exists(Path.Combine(dir, Exe))) continue;
            if (best == null || v > best) best = v;
        }
        return best;
    }

    /// <summary>Squirrel's uninstall entry of this Windows sign-in (Settings › Apps lists Dreamshift).</summary>
    static bool Registered()
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + AppFolder))
            {
                return k != null;
            }
        }
        catch (Exception) { return true; } // not readable: trust the files as before
    }

    /// <summary>Squirrel's Setup.exe out of this file into a folder of its own, run with our arguments.</summary>
    static int RunSquirrel(string[] args)
    {
        string dir = Path.Combine(Path.GetTempPath(), "DreamshiftSetup-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        string setup = Path.Combine(dir, "TaskdeskSetup.exe");
        try
        {
            using (Stream src = Assembly.GetExecutingAssembly().GetManifestResourceStream("SquirrelSetup.exe"))
            using (FileStream dst = File.Create(setup))
            {
                src.CopyTo(dst);
            }
            var psi = new ProcessStartInfo(setup, string.Join(" ", args.Select(Quote)));
            psi.UseShellExecute = false;
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception e)
        {
            Tell("Dreamshift konnte nicht installiert werden: " + e.Message, "Dreamshift could not be installed: " + e.Message);
            return 1;
        }
        finally
        {
            try { Directory.Delete(dir, true); } catch (Exception) { } // a setup that restarted itself still runs from it
        }
    }

    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
        return "\"" + a.Replace("\"", "\\\"") + "\"";
    }
}
