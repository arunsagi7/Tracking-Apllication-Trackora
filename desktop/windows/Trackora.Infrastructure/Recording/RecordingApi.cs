using System.Net.Http.Headers;
using Trackora.Core.Models;
using Trackora.Core.Recording;
using Trackora.Infrastructure.Http;

namespace Trackora.Infrastructure.Recording;

/// <summary>Talks to the backend, and sends the encrypted video straight to the storage address the backend gave.</summary>
public sealed class RecordingApi : IRecordingApi
{
    private readonly IApiClient _api;
    private readonly HttpClient _storage;

    /// <param name="storage">A client WITHOUT the Trackora sign-in: the storage must never receive it.</param>
    public RecordingApi(IApiClient api, HttpClient storage) { _api = api; _storage = storage; }

    public Task<RecordingStatusDto> GetStatusAsync(CancellationToken ct = default) =>
        _api.SendAsync<RecordingStatusDto>(HttpMethod.Get, "recordings/my-status", ct: ct);

    public Task<RecordingTicketDto> CreateTicketAsync(RecordingTicketRequestDto request, CancellationToken ct = default) =>
        _api.SendAsync<RecordingTicketDto>(HttpMethod.Post, "recordings/tickets", request, ct: ct);

    public Task CompleteAsync(Guid recordingId, CancellationToken ct = default) =>
        _api.SendAsync(HttpMethod.Post, $"recordings/{recordingId}/complete", ct: ct);

    public async Task UploadAsync(RecordingTicketDto ticket, byte[] encrypted, CancellationToken ct = default)
    {
        if (ticket.UploadUrl is null)   // development server without cloud storage
        {
            await _api.SendAsync(HttpMethod.Put, $"recordings/{ticket.Id}/content",
                new RecordingContentDto(Convert.ToBase64String(encrypted)), ct: ct).ConfigureAwait(false);
            return;
        }
        if (!Uri.TryCreate(ticket.UploadUrl, UriKind.Absolute, out var url) || (url.Scheme != Uri.UriSchemeHttps && !url.IsLoopback))
            throw new ApiException(ApiErrorKind.Unexpected, "The storage address is not a secure address.");
        using var content = new ByteArrayContent(encrypted);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        try
        {
            using var response = await _storage.PutAsync(url, content, ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                throw new ApiException(ApiErrorKind.Unavailable, "The recording storage did not accept the upload.", (int)response.StatusCode);
        }
        catch (HttpRequestException ex)
        {
            throw new ApiException(ApiErrorKind.Network, "Cannot reach the recording storage.", inner: ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new ApiException(ApiErrorKind.Unavailable, "The recording storage did not answer in time.", inner: ex);
        }
    }
}
