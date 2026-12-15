import { it, expect, vi } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import AccountPortal from '../AccountPortal';
import { accountApi } from '../services/api';
vi.mock('../services/api', () => ({
  API_BASE_URL: '',
  accountApi: {
    get: vi.fn().mockRejectedValue({ response: { status: 401 } }),
    post: vi.fn(),
  },
}));

it('prefills the recovery email and returns to login', async () => {
  render(<AccountPortal />);
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'demo@example.org' } });
  fireEvent.click(screen.getByText('Quên mật khẩu?'));
  fireEvent.click(screen.getByText('Gửi liên kết'));
  await screen.findByText('Kiểm tra email');
  expect(accountApi.post).toHaveBeenCalledWith('/api/v1/auth/forgot-password', { email: 'demo@example.org' });
  fireEvent.click(screen.getByText('Quay lại đăng nhập'));
  expect(screen.getByText('Quên mật khẩu?')).toBeInTheDocument();
});
it('clears the link, checks confirmation and submits the new password', async () => {
  const token = 'a'.repeat(64);
  window.history.replaceState({}, '', '/#reset=' + token);
  render(<AccountPortal />);
  expect(window.location.hash).toBe('');
  const password = 'longpassword123';
  fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: password } });
  const confirm = screen.getByLabelText('Xác nhận mật khẩu');
  fireEvent.change(confirm, { target: { value: password + 'x' } });
  fireEvent.click(screen.getByText('Lưu mật khẩu mới'));
  expect(screen.getByRole('alert')).toHaveTextContent('chưa khớp');
  fireEvent.change(confirm, { target: { value: password } });
  fireEvent.click(screen.getByText('Lưu mật khẩu mới'));
  await screen.findByText('Đã đổi mật khẩu');
  expect(accountApi.post).toHaveBeenCalledWith('/api/v1/auth/reset-password', { token, password });
});

it('accepts a reset link pasted into the open recovery tab', async () => {
  render(<AccountPortal />);
  fireEvent.click(await screen.findByText('Quên mật khẩu?'));
  window.history.replaceState({}, '', '/#reset=' + 'b'.repeat(64));
  fireEvent(window, new Event('hashchange'));
  expect(await screen.findByText('Đặt mật khẩu mới')).toBeInTheDocument();
  expect(window.location.hash).toBe('');
});
