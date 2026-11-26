import { describe, expect, it, vi } from 'vitest';
import { ApiError, errorMessage } from './api';
import { loadModuleTest, LOGIN_FOR_TEST, PRIVATE_COURSE_TEST } from './moduleTest';

const tests = [{ question: 'q', options: ['a', 'b'], correct: 0, explanation: 'e' }];

describe('loadModuleTest', () => {
  it('отдаёт тест сразу, если доступ есть', async () => {
    const enroll = vi.fn();
    const r = await loadModuleTest({ test: async () => ({ tests }), enroll });
    expect(r).toEqual({ kind: 'ok', tests });
    expect(enroll).not.toHaveBeenCalled();
  });
  it('на 403 записывает на курс и повторяет один раз', async () => {
    const test = vi.fn().mockRejectedValueOnce(new ApiError('Нет доступа', 403)).mockResolvedValueOnce({ tests });
    const enroll = vi.fn().mockResolvedValue(undefined);
    expect(await loadModuleTest({ test, enroll })).toEqual({ kind: 'ok', tests });
    expect(enroll).toHaveBeenCalledTimes(1);
    expect(test).toHaveBeenCalledTimes(2);
  });
  it('если записаться нельзя, курс закрыт', async () => {
    const test = vi.fn().mockRejectedValue(new ApiError('Нет доступа', 403));
    const enroll = vi.fn().mockRejectedValue(new ApiError('закрыт', 403));
    expect(await loadModuleTest({ test, enroll })).toEqual({ kind: 'private', message: PRIVATE_COURSE_TEST });
    expect(test).toHaveBeenCalledTimes(1);
  });
  it('повтор после записи не зацикливается', async () => {
    const test = vi.fn().mockRejectedValue(new ApiError('Нет доступа', 403));
    const r = await loadModuleTest({ test, enroll: async () => undefined });
    expect(r).toEqual({ kind: 'private', message: PRIVATE_COURSE_TEST });
    expect(test).toHaveBeenCalledTimes(2);
  });
  it('на 401 просит войти', async () => {
    const r = await loadModuleTest({ test: async () => Promise.reject(new ApiError('x', 401)), enroll: async () => undefined });
    expect(r).toEqual({ kind: 'login', message: LOGIN_FOR_TEST });
  });
  it('401 при записи тоже просит войти', async () => {
    const test = vi.fn().mockRejectedValue(new ApiError('x', 403));
    const r = await loadModuleTest({ test, enroll: async () => Promise.reject(new ApiError('x', 401)) });
    expect(r.kind).toBe('login');
  });
  it('прочие сбои отдаёт текстом', async () => {
    const r = await loadModuleTest({ test: async () => Promise.reject(new ApiError('Не удалось собрать тест', 502)), enroll: async () => undefined });
    expect(r).toEqual({ kind: 'error', message: 'Не удалось собрать тест' });
  });
  it('ошибка сборки после записи показывается как есть', async () => {
    const test = vi.fn().mockRejectedValueOnce(new ApiError('x', 403)).mockRejectedValueOnce(new ApiError('Не удалось собрать тест', 502));
    const r = await loadModuleTest({ test, enroll: async () => undefined });
    expect(r).toEqual({ kind: 'error', message: 'Не удалось собрать тест' });
  });
});

describe('errorMessage', () => {
  it('401 с английским текстом бэкенда отдаёт русский', () => {
    expect(errorMessage(401, { detail: 'Not authenticated' })).toBe('Войдите в аккаунт, чтобы продолжить');
    expect(errorMessage(401, {})).toBe('Войдите в аккаунт, чтобы продолжить');
  });
  it('русский текст 401 сохраняется', () => {
    expect(errorMessage(401, { detail: 'Неверный логин или пароль' })).toBe('Неверный логин или пароль');
  });
});
