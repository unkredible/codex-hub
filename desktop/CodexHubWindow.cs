using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class HubWindow : Form
{
    const int WindowCaption = 0x00C00000;
    const int CalculateClientArea = 0x0083;
    const int RectangleTopOffset = sizeof(int);
    static readonly string[] ThemeNames = { "orange", "blue", "teal", "green", "violet", "rose", "graphite" };
    readonly Uri address;
    readonly WebView2 web = new WebView2();
    public bool StartupFailed { get; private set; }

    HubWindow(Uri address)
    {
        this.address = address;
        Text = "Codex Hub";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        var area = Screen.PrimaryScreen.WorkingArea.Size;
        Size = new Size(Math.Min(1300, area.Width), Math.Min(860, area.Height));
        BackColor = Color.FromArgb(89, 11, 8);
        web.DefaultBackgroundColor = BackColor;
        web.Dock = DockStyle.Fill;
        Controls.Add(web);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var style = base.CreateParams;
            style.Style &= ~WindowCaption;
            return style;
        }
    }

    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr window);

    protected override void WndProc(ref Message message)
    {
        if (message.Msg != CalculateClientArea || message.LParam == IntPtr.Zero || IsZoomed(message.HWnd))
        {
            base.WndProc(ref message);
            return;
        }

        // Keep the side and bottom resize borders, and let the web view paint to the top edge.
        // Both Win32 variants of this message place the proposed RECT first.
        var top = Marshal.ReadInt32(message.LParam, RectangleTopOffset);
        base.WndProc(ref message);
        Marshal.WriteInt32(message.LParam, RectangleTopOffset, top);
        message.Result = IntPtr.Zero;
    }

    protected override async void OnShown(EventArgs args)
    {
        base.OnShown(args);
        try
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Codex Hub", "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await web.EnsureCoreWebView2Async(environment);
            var browser = web.CoreWebView2;
            browser.Settings.IsNonClientRegionSupportEnabled = true;
            browser.Settings.IsZoomControlEnabled = false;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.WebMessageReceived += UpdateIcon;
            browser.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
            {
                Uri target;
                e.Cancel = !Uri.TryCreate(e.Uri, UriKind.Absolute, out target)
                    || (target.GetLeftPart(UriPartial.Authority) != address.GetLeftPart(UriPartial.Authority)
                        && target.Scheme != "codex");
            };
            browser.LaunchingExternalUriScheme += delegate(object sender, CoreWebView2LaunchingExternalUriSchemeEventArgs e)
            {
                Uri target;
                e.Cancel = !e.IsUserInitiated || !Uri.TryCreate(e.Uri, UriKind.Absolute, out target)
                    || target.Scheme != "codex";
            };
            browser.NewWindowRequested += (sender, e) => { e.Handled = true; };
            web.Source = address;
        }
        catch (Exception)
        {
            if (IsDisposed || Disposing) return;
            StartupFailed = true;
            Close();
        }
    }

    void UpdateIcon(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        Uri source;
        if (!Uri.TryCreate(args.Source, UriKind.Absolute, out source)
            || source.GetLeftPart(UriPartial.Authority) != address.GetLeftPart(UriPartial.Authority)) return;
        string theme;
        try { theme = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (Array.IndexOf(ThemeNames, theme) < 0) return;
        var iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icons", theme + ".ico");
        if (!File.Exists(iconPath)) return;
        var previous = Icon;
        Icon = new Icon(iconPath);
        if (previous != null) previous.Dispose();
    }

    [STAThread]
    static int Main(string[] args)
    {
        Uri address;
        if (args.Length != 1 || !Uri.TryCreate(args[0], UriKind.Absolute, out address)
            || address.Scheme != "http" || address.Host != "127.0.0.1") return 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new HubWindow(address))
        {
            Application.Run(window);
            return window.StartupFailed ? 2 : 0;
        }
    }
}
