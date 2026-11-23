using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using Trackora.Desktop.ViewModels;

namespace Trackora.Desktop.Views
{
    public partial class LoginView : UserControl
    {
        public LoginView()
        {
            InitializeComponent();
            // PasswordBox cannot be data-bound; keep it in sync with the view model by hand.
            PasswordInput.PasswordChanged += (_, _) =>
            {
                if (DataContext is LoginViewModel vm && vm.Password != PasswordInput.Password)
                    vm.Password = PasswordInput.Password;
            };
            DataContextChanged += OnDataContextChanged;
            Loaded += (_, _) => SlugBox.Focus();
        }

        private void OnDataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
        {
            if (e.NewValue is LoginViewModel vm)
            {
                PasswordInput.Password = vm.Password;
                vm.PropertyChanged += OnViewModelChanged;
            }
        }

        private void OnViewModelChanged(object? sender, PropertyChangedEventArgs e)
        {
            if (e.PropertyName == nameof(LoginViewModel.Password) && sender is LoginViewModel vm &&
                PasswordInput.Password != vm.Password)
                PasswordInput.Password = vm.Password;
        }
    }
}
