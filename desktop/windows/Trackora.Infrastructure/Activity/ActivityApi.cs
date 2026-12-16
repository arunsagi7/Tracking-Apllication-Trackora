using Trackora.Core.Activity;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Activity;

public sealed class ActivityApi : IActivityApi, IAppIconApi
{
    private readonly IApiClient _api;
    public ActivityApi(IApiClient api) => _api = api;

    public Task<PolicyInfo> GetPolicyAsync(CancellationToken ct = default) =>
        _api.SendAsync<PolicyInfo>(HttpMethod.Get, "monitoring/policy", ct: ct);

    public Task<PolicyInfo> AcceptPolicyAsync(string version, CancellationToken ct = default) =>
        _api.SendAsync<PolicyInfo>(HttpMethod.Post, "monitoring/policy/accept", new AcceptPolicyRequest(version), ct: ct);

    public Task<TrackingStatusDto> GetTrackingStatusAsync(CancellationToken ct = default) =>
        _api.SendAsync<TrackingStatusDto>(HttpMethod.Get, "activity/tracking-status", ct: ct);

    public Task<UploadResultDto> UploadAsync(UploadRequestDto request, CancellationToken ct = default) =>
        _api.SendAsync<UploadResultDto>(HttpMethod.Post, "activity/events", request, ct: ct);

    public Task<ReclassifyResultDto> ReclassifyIdleAsync(Guid clientEventId, string? reason, CancellationToken ct = default) =>
        _api.SendAsync<ReclassifyResultDto>(HttpMethod.Post, "activity/idle/reclassify",
            new ReclassifyIdleRequestDto(clientEventId, reason), ct: ct);

    public Task<IdleRequestResultDto> RequestIdleAsWorkAsync(Guid clientEventId, string reason, CancellationToken ct = default) =>
        _api.SendAsync<IdleRequestResultDto>(HttpMethod.Post, "activity/idle/requests",
            new IdleRequestCreateDto(clientEventId, reason), ct: ct);

    public Task<KnownAppIconsDto> GetKnownAppIconsAsync(CancellationToken ct = default) =>
        _api.SendAsync<KnownAppIconsDto>(HttpMethod.Get, "activity/app-icons/known", ct: ct);

    public Task<AppIconResultDto> UploadAppIconsAsync(AppIconUploadDto request, CancellationToken ct = default) =>
        _api.SendAsync<AppIconResultDto>(HttpMethod.Post, "activity/app-icons", request, ct: ct);
}
