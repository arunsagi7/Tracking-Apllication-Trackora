import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LoginPage from '@/pages/Authentication/LoginPage'
import ForgotPasswordPage from '@/pages/Authentication/ForgotPasswordPage'
import ResetPasswordPage from '@/pages/Authentication/ResetPasswordPage'
import MyProfilePage from '@/pages/Employee/MyProfilePage'
import { authService } from '@/services/authService'
import { useAuthStore } from '@/stores/authStore'

vi.mock('@/services/authService', () => ({
  authService: { login: vi.fn(), mfaLogin: vi.fn(), me: vi.fn(), forgotPassword: vi.fn(), resetPassword: vi.fn(), changePassword: vi.fn() },
}))
const api = vi.mocked(authService)
const tokens = { access_token: 'a', token_type: 'bearer', expires_in: 60, refresh_token: 'r', refresh_expires_in: 600 }
const me = { id: 'u', organization_id: 'o', email: 'ann@acme.com', role: 'ADMIN', is_active: true, created_at: '', updated_at: '', organization: { id: 'o', name: 'Acme', slug: 'acme' }, employee_id: null, department_id: null }

beforeEach(() => {
  vi.resetAllMocks()
  useAuthStore.setState({ user: null, organization: null, status: 'unauthenticated', isLoading: false, sessionNotice: null })
})

async function fillLogin(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/organization slug/i), 'acme')
  await user.type(screen.getByLabelText(/email/i), 'ann@acme.com')
  await user.type(screen.getByLabelText(/^password$/i), 'Password123')
  await user.click(screen.getByRole('button', { name: /^sign in$/i }))
}

describe('Login with MFA', () => {
  it('shows the code step and completes the second factor', async () => {
    const user = userEvent.setup()
    api.login.mockResolvedValue({ mfa_required: true, mfa_token: 'mfa-tok' } as never)
    api.mfaLogin.mockResolvedValue(tokens)
    api.me.mockResolvedValue(me as never)
    render(<MemoryRouter initialEntries={['/login']}><Routes>
      <Route path="/login" element={<LoginPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} />
    </Routes></MemoryRouter>)
    await fillLogin(user)
    expect(await screen.findByText(/two-factor verification/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/authentication code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    await waitFor(() => expect(api.mfaLogin).toHaveBeenCalledWith('mfa-tok', '123456', undefined))
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })

  it('a normal login never asks for a code', async () => {
    const user = userEvent.setup()
    api.login.mockResolvedValue({ mfa_required: false, ...tokens } as never)
    api.me.mockResolvedValue(me as never)
    render(<MemoryRouter initialEntries={['/login']}><Routes>
      <Route path="/login" element={<LoginPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} />
    </Routes></MemoryRouter>)
    await fillLogin(user)
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
    expect(screen.queryByText(/two-factor/i)).not.toBeInTheDocument()
  })
})

describe('Forgot password', () => {
  it('always shows a neutral confirmation, even for an unknown account', async () => {
    const user = userEvent.setup()
    api.forgotPassword.mockResolvedValue()
    render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>)
    await user.type(screen.getByLabelText(/organization slug/i), 'acme')
    await user.type(screen.getByLabelText(/email/i), 'who@acme.com')
    await user.click(screen.getByRole('button', { name: /send reset link/i }))
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
    expect(api.forgotPassword).toHaveBeenCalledWith('who@acme.com', 'acme')
  })
})

describe('Reset password', () => {
  it('rejects a weak password before calling the server', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/reset-password?token=abcdefghijklmnopqrstuvwxyz']}><Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
    </Routes></MemoryRouter>)
    await user.type(screen.getByLabelText('New password'), 'short')
    await user.type(screen.getByLabelText('Confirm new password'), 'short')
    await user.click(screen.getByRole('button', { name: /set new password/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/weak password/i)
    expect(api.resetPassword).not.toHaveBeenCalled()
  })

  it('sets a valid password and confirms', async () => {
    const user = userEvent.setup()
    api.resetPassword.mockResolvedValue()
    render(<MemoryRouter initialEntries={['/reset-password?token=abcdefghijklmnopqrstuvwxyz']}><Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
    </Routes></MemoryRouter>)
    await user.type(screen.getByLabelText('New password'), 'Password123')
    await user.type(screen.getByLabelText('Confirm new password'), 'Password123')
    await user.click(screen.getByRole('button', { name: /set new password/i }))
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument()
    expect(api.resetPassword).toHaveBeenCalledWith('abcdefghijklmnopqrstuvwxyz', 'Password123')
  })

  it('shows a helpful message when the token is missing', () => {
    render(<MemoryRouter initialEntries={['/reset-password']}><Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
    </Routes></MemoryRouter>)
    expect(screen.getByText(/invalid reset link/i)).toBeInTheDocument()
  })
})

describe('Change password (profile)', () => {
  it('changes the password and clears the form', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ user: me as never })
    api.changePassword.mockResolvedValue(tokens)
    render(<MemoryRouter><MyProfilePage /></MemoryRouter>)
    await user.type(screen.getByLabelText(/current password/i), 'OldPass123')
    await user.type(screen.getByLabelText('New password'), 'NewPass123')
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPass123')
    await user.click(screen.getByRole('button', { name: /change password/i }))
    await waitFor(() => expect(api.changePassword).toHaveBeenCalledWith('OldPass123', 'NewPass123'))
    expect(await screen.findByText(/your password has been changed/i)).toBeInTheDocument()
  })

  it('refuses when the new passwords do not match', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ user: me as never })
    render(<MemoryRouter><MyProfilePage /></MemoryRouter>)
    await user.type(screen.getByLabelText(/current password/i), 'OldPass123')
    await user.type(screen.getByLabelText('New password'), 'NewPass123')
    await user.type(screen.getByLabelText('Confirm new password'), 'Different123')
    await user.click(screen.getByRole('button', { name: /change password/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i)
    expect(api.changePassword).not.toHaveBeenCalled()
  })
})
