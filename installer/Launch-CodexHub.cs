using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class LaunchCodexHub
{
    [STAThread]
    static int Main()
    {
        var folder = AppDomain.CurrentDomain.BaseDirectory;
        var startInfo = new ProcessStartInfo
        {
            FileName = Path.Combine(folder, "runtime", "node.exe"),
            Arguments = "server.mjs --open",
            WorkingDirectory = folder,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        try
        {
            using (var server = Process.Start(startInfo))
                if (!server.WaitForExit(3000) || server.ExitCode == 0) return 0;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show("The Codex Hub runtime is unavailable. Reinstall Codex Hub.", "Codex Hub",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        MessageBox.Show("Codex Hub could not start. If another version is open, close it and try again.",
            "Codex Hub", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }
}
