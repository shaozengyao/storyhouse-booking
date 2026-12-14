import { http } from './http';
import type { AuthUser, LoginPayload, LoginResult } from '@/types/api';

export const authApi = {
  login: (payload: LoginPayload): Promise<LoginResult> =>
    http.post<LoginResult>('/auth/login', payload),
  me: (): Promise<AuthUser> => http.get<AuthUser>('/auth/me'),
};
