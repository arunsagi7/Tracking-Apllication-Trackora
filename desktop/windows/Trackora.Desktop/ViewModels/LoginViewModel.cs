using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Trackora.Core.Abstractions;
using Trackora.Core.Models;
using Trackora.Core.Rules;
using Trackora.Desktop.Mvvm;

namespace Trackora.Desktop.ViewModels
{
    public sealed class LoginViewModel : ObservableObject
    {
        private readonly IAuthService _auth;
        private readonly Func<Task> _onSignedIn;
        private string _slug = string.Empty;
        private string _email = string.Empty;
        private string _password = string.Empty;
        private bool _showPassword;
        private bool _keepSignedIn = true;
        private bool _remember;
        private readonly Action<string?>? _saveSlug;
        private bool _isBusy;
        private string? _error;
        private string? _slugError, _emailError, _passwordError;

        public LoginViewModel(IAuthService auth, Func<Task> onSignedIn, string? initialMessage = null, string? lastSlug = null,
            string? lastEmail = null, Action<string?>? saveSlug = null)
        {
            _auth = auth;
            _onSignedIn = onSignedIn;
            _saveSlug = saveSlug;
            _remember = !string.IsNullOrEmpty(lastSlug);
            _error = initialMessage;
            _slug = lastSlug ?? string.Empty;
            _email = lastEmail ?? string.Empty;
            LoginCommand = new AsyncCommand(LoginAsync, () => !IsBusy, ex => Error = "Something went wrong. Please try again.");
        }

        public AsyncCommand LoginCommand { get; }

        public string OrganizationSlug { get => _slug; set { if (Set(ref _slug, value)) SlugError = null; } }
        public string Email { get => _email; set { if (Set(ref _email, value)) EmailError = null; } }
        public string Password { get => _password; set { if (Set(ref _password, value)) PasswordError = null; } }
        public bool RememberOrganization { get => _remember; set => Set(ref _remember, value); }
        public bool KeepSignedIn { get => _keepSignedIn; set => Set(ref _keepSignedIn, value); }

        public bool ShowPassword
        {
            get => _showPassword;
            set { if (Set(ref _showPassword, value)) OnPropertyChanged(nameof(IsPasswordHidden)); }
        }
        public bool IsPasswordHidden => !_showPassword;

        public bool IsBusy
        {
            get => _isBusy;
            private set { if (Set(ref _isBusy, value)) { OnPropertyChanged(nameof(IsIdle)); OnPropertyChanged(nameof(ButtonText)); } }
        }
        public bool IsIdle => !_isBusy;
        public string ButtonText => _isBusy ? "Signing in…" : "Sign in";

        public string? Error { get => _error; private set { if (Set(ref _error, value)) OnPropertyChanged(nameof(HasError)); } }
        public bool HasError => !string.IsNullOrEmpty(_error);
        public string? SlugError { get => _slugError; private set => Set(ref _slugError, value); }
        public string? EmailError { get => _emailError; private set => Set(ref _emailError, value); }
        public string? PasswordError { get => _passwordError; private set => Set(ref _passwordError, value); }

        public void ClearPassword() => Password = string.Empty;

        private async Task LoginAsync()
        {
            Error = null;
            IReadOnlyDictionary<string, string> problems = LoginInputValidator.Validate(OrganizationSlug, Email, Password);
            SlugError = problems.TryGetValue("slug", out var s) ? s : null;
            EmailError = problems.TryGetValue("email", out var e) ? e : null;
            PasswordError = problems.TryGetValue("password", out var p) ? p : null;
            if (problems.Count > 0) return;

            IsBusy = true;
            LoginCommand.RaiseCanExecuteChanged();
            try
            {
                await _auth.LoginAsync(OrganizationSlug, Email, Password, KeepSignedIn);
                _saveSlug?.Invoke(RememberOrganization ? OrganizationSlug.Trim().ToLowerInvariant() : null);
                ClearPassword();
                await _onSignedIn();
            }
            catch (ApiException ex)
            {
                Error = ex.Message;
                if (ex.Kind == ApiErrorKind.InvalidCredentials) ClearPassword();
            }
            finally
            {
                IsBusy = false;
            }
        }
    }
}
