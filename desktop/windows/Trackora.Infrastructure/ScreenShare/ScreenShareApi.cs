using Trackora.Core.ScreenShare;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.ScreenShare;

/// <summary>Employee endpoints of /api/v1/screen-share. The employee always comes from the access token.</summary>
public sealed class ScreenShareApi : IScreenShareApi
{
    private readonly IApiClient _api;
    public ScreenShareApi(IApiClient api) => _api = api;

    public Task<MyPendingDto> GetPendingAsync(CancellationToken ct = default) =>
        _api.SendAsync<MyPendingDto>(HttpMethod.Get, "screen-share/my/pending", ct: ct);

    public Task<PublisherTokenDto> ApproveAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<PublisherTokenDto>(HttpMethod.Post, $"screen-share/my/{requestId}/approve", ct: ct);

    public Task<ShareRequestDto> RejectAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<ShareRequestDto>(HttpMethod.Post, $"screen-share/my/{requestId}/reject", ct: ct);

    public Task<ShareRequestDto> StartedAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<ShareRequestDto>(HttpMethod.Post, $"screen-share/my/{requestId}/started", ct: ct);

    public Task<HeartbeatDto> HeartbeatAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<HeartbeatDto>(HttpMethod.Post, $"screen-share/my/{requestId}/heartbeat", ct: ct);

    public Task<ShareRequestDto> StopAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<ShareRequestDto>(HttpMethod.Post, $"screen-share/my/{requestId}/stop", ct: ct);

    public Task<PublisherTokenDto> DirectTokenAsync(Guid requestId, CancellationToken ct = default) =>
        _api.SendAsync<PublisherTokenDto>(HttpMethod.Post, $"screen-share/my/{requestId}/direct-token", ct: ct);
}
