using System.Text.RegularExpressions;

namespace Trackora.Tests;

/// <summary>
/// Source checks that fail the build's test run if screen sharing could start without the employee's consent:
/// an automatic approval call, a screen-picker bypass, or a hidden sharing indicator.
/// They read the source tree next to the solution (or TRACKORA_WINDOWS_ROOT).
/// </summary>
public sealed class ConsentGuardTests
{
    private static string Root()
    {
        var env = Environment.GetEnvironmentVariable("TRACKORA_WINDOWS_ROOT");
        if (!string.IsNullOrEmpty(env)) return env;
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Trackora.Windows.sln"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("Trackora.Windows.sln not found above " + AppContext.BaseDirectory);
    }

    private static string Read(params string[] parts) => File.ReadAllText(Path.Combine(new[] { Root() }.Concat(parts).ToArray()));

    private static IEnumerable<(string Path, string Text)> Sources(string project, params string[] patterns) =>
        patterns.SelectMany(p => Directory.EnumerateFiles(Path.Combine(Root(), project), p, SearchOption.AllDirectories))
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}"))
            .Where(f => !f.EndsWith("livekit-client.umd.js", StringComparison.OrdinalIgnoreCase))
            .Select(f => (f, File.ReadAllText(f)));

    [Fact]
    public void The_coordinator_never_approves_by_itself()
    {
        var code = Read("Trackora.Core", "ScreenShare", "ScreenShareCoordinator.cs");
        // The only allowed occurrences: the method's own declaration and the HTTP call inside it.
        var calls = Regex.Matches(code, @"(?<!_api\.)(?<!Task<bool> )\bApproveAsync\s*\(");
        Assert.Empty(calls.Select(m => m.Value));
    }

    [Fact]
    public void Only_the_Allow_button_of_the_consent_prompt_approves()
    {
        var approvals = Sources("Trackora.Desktop", "*.cs")
            .SelectMany(s => Regex.Matches(s.Text, @"\.ApproveAsync\s*\(").Select(_ => s.Path)).ToList();
        Assert.Equal(1, approvals.Count);
        Assert.True(approvals[0].EndsWith("ScreenShareViewModel.cs", StringComparison.Ordinal));
        var vm = Read("Trackora.Desktop", "ScreenShare", "ScreenShareViewModel.cs");
        Assert.True(Regex.IsMatch(vm, @"new ShareRequestWindow\("));
        Assert.True(Regex.IsMatch(vm, @"Answered\s*\+=[\s\S]{0,200}if\s*\(\s*allow\s*\)[\s\S]{0,160}_coordinator\.ApproveAsync\(\s*pending\.Id"));
    }

    [Theory]
    [InlineData("auto-select-desktop-capture-source")]
    [InlineData("use-fake-ui-for-media-stream")]
    [InlineData("AdditionalBrowserArguments")]
    [InlineData("auto-accept-camera-and-microphone-capture")]
    [InlineData("preferCurrentTab")]
    public void No_screen_picker_bypass(string forbidden)
    {
        foreach (var (path, text) in Sources("Trackora.Desktop", "*.cs", "*.js", "*.html", "*.xaml", "*.json"))
            Assert.False(text.Contains(forbidden, StringComparison.OrdinalIgnoreCase), $"{forbidden} found in {path}");
    }

    [Fact]
    public void The_sharing_indicator_is_never_hidden()
    {
        foreach (var (path, text) in Sources("Trackora.Desktop", "*.cs", "*.xaml"))
        {
            if (!Path.GetFileName(path).StartsWith("ScreenShare", StringComparison.Ordinal) && !path.EndsWith("WebViewScreenPublisher.cs", StringComparison.Ordinal)) continue;
            Assert.False(Regex.IsMatch(text, @"Opacity\s*=\s*""?0(\.0*)?""?\s*[;""\s]"), $"zero opacity in {path}");
            Assert.False(Regex.IsMatch(text, @"(Left|Top)\s*=\s*-\s*\d{3,}"), $"off-screen position in {path}");
            Assert.False(Regex.IsMatch(text, @"Visibility\s*=\s*(""|Visibility\.)(Hidden|Collapsed)"), $"hidden window in {path}");
            Assert.False(Regex.IsMatch(text, @"\bsilent\b", RegexOptions.IgnoreCase), $"'silent' mode in {path}");
        }
        var bar = Read("Trackora.Desktop", "ScreenShare", "ScreenShareBar.xaml");
        Assert.True(bar.Contains("Topmost=\"True\"", StringComparison.Ordinal));
        Assert.True(bar.Contains("ShowInTaskbar=\"True\"", StringComparison.Ordinal));
    }

    [Fact]
    public void Capture_is_refused_unless_an_approved_start_is_in_progress_and_the_indicator_is_visible()
    {
        var pub = Read("Trackora.Desktop", "ScreenShare", "WebViewScreenPublisher.cs");
        Assert.True(Regex.IsMatch(pub, @"ScreenCaptureStarting\s*\+=[^;]*_captureAllowed[^;]*IsVisibleToEmployee[^;]*e\.Cancel\s*=\s*true"));
        Assert.False(pub.Contains("LIVEKIT_API_SECRET", StringComparison.Ordinal));
    }

    [Fact]
    public void No_livekit_secret_anywhere_in_the_desktop_app()
    {
        foreach (var project in new[] { "Trackora.Desktop", "Trackora.Core", "Trackora.Infrastructure" })
            foreach (var (path, text) in Sources(project, "*.cs", "*.js", "*.json", "*.html"))
                Assert.False(Regex.IsMatch(text, @"LIVEKIT_API_(SECRET|KEY)|ApiSecret", RegexOptions.IgnoreCase), $"LiveKit credential name in {path}");
    }

    // ---- direct live views (policy v4) ----------------------------------------------------------------------------

    [Fact]
    public void A_direct_view_shows_the_notice_before_asking_for_a_token_or_capturing()
    {
        var code = Read("Trackora.Core", "ScreenShare", "ScreenShareCoordinator.cs");
        var start = code.IndexOf("private async Task StartDirectAsync", StringComparison.Ordinal);
        Assert.True(start > 0, "StartDirectAsync not found");
        var body = code[start..];
        var show = body.IndexOf("_indicator!.ShowFor(view)", StringComparison.Ordinal);
        var token = body.IndexOf("_api.DirectTokenAsync(", StringComparison.Ordinal);
        var publish = body.IndexOf("_direct!.StartAsync(", StringComparison.Ordinal);
        Assert.True(show > 0 && token > show && publish > token, "order must be: notice, token, publish");
        Assert.True(Regex.IsMatch(body, @"_direct!\.StartAsync\(\s*token\s*,\s*\(\)\s*=>\s*_indicator\.IsVisibleToEmployee"));
        // Only the coordinator asks for a direct publish token or starts the direct publisher.
        foreach (var project in new[] { "Trackora.Desktop", "Trackora.Core" })
            foreach (var (path, text) in Sources(project, "*.cs"))
                if (!path.EndsWith("ScreenShareCoordinator.cs", StringComparison.Ordinal))
                    Assert.False(Regex.IsMatch(text, @"\.DirectTokenAsync\s*\(|IDirectScreenPublisher[^;]*\.StartAsync\("), $"direct start outside the coordinator in {path}");
    }

    [Fact]
    public void The_capture_loop_checks_the_notice_before_every_capture_and_before_every_push()
    {
        var loop = Read("Trackora.Infrastructure", "ScreenShare", "CaptureLoop.cs");
        Assert.True(Regex.IsMatch(loop, @"if \(!_indicatorVisible\(\)\)[\s\S]{0,400}else[\s\S]{0,200}_source\.CaptureFrame\(\)"));
        Assert.True(Regex.IsMatch(loop, @"if \(_stop \|\| !_indicatorVisible\(\)\) continue;\s*_push\("));
    }

    [Fact]
    public void The_direct_view_notice_stays_on_top_in_the_taskbar_and_closing_it_stops_the_view()
    {
        var bar = Read("Trackora.Desktop", "ScreenShare", "ScreenShareDirectBar.xaml");
        Assert.True(bar.Contains("Topmost=\"True\"", StringComparison.Ordinal));
        Assert.True(bar.Contains("ShowInTaskbar=\"True\"", StringComparison.Ordinal));
        Assert.True(bar.Contains("Stop Sharing", StringComparison.Ordinal));
        var code = Read("Trackora.Desktop", "ScreenShare", "ScreenShareDirectBar.xaml.cs");
        Assert.True(Regex.IsMatch(code, @"OnClosing[\s\S]{0,200}e\.Cancel = true;[\s\S]{0,120}StopClicked\?\.Invoke"));
        Assert.True(code.Contains("ViewerText.Text", StringComparison.Ordinal) && code.Contains("ReasonText.Text", StringComparison.Ordinal));
    }

    [Fact]
    public void Direct_views_use_native_capture_never_a_browser_picker_bypass_and_no_window_is_excluded_from_capture()
    {
        foreach (var project in new[] { "Trackora.Desktop", "Trackora.Infrastructure" })
            foreach (var (path, text) in Sources(project, "*.cs", "*.xaml", "*.js", "*.html"))
            {
                Assert.False(text.Contains("SetWindowDisplayAffinity", StringComparison.Ordinal), $"capture exclusion in {path}");
                Assert.False(text.Contains("WDA_EXCLUDEFROMCAPTURE", StringComparison.Ordinal), $"capture exclusion in {path}");
            }
        var publisher = Read("Trackora.Infrastructure", "ScreenShare", "NativeScreenPublisher.cs");
        Assert.True(publisher.Contains("IsAllowedUrl(token.Url)", StringComparison.Ordinal));
        Assert.False(publisher.Contains("WebView", StringComparison.Ordinal));
    }
}
