// Открытие теста модуля: чужой общедоступный курс записывает пользователя при первом тесте
import { ApiError, type TestQuestion } from './api';

export const LOGIN_FOR_TEST = 'Войдите, чтобы пройти тест';
export const PRIVATE_COURSE_TEST = 'Этот курс закрыт автором. Запишитесь на него или попросите доступ.';

export type TestLoad =
  | { kind: 'ok'; tests: TestQuestion[] }
  | { kind: 'login'; message: string }
  | { kind: 'private'; message: string }
  | { kind: 'error'; message: string };

const status = (e: unknown) => (e instanceof ApiError ? e.status : 0);

// Тест открывается явным действием, поэтому на 403 можно записаться на курс и повторить один раз
export async function loadModuleTest(deps: { test: () => Promise<{ tests: TestQuestion[] }>; enroll: () => Promise<unknown> }): Promise<TestLoad> {
  const fail = (e: unknown): TestLoad => {
    if (status(e) === 401) return { kind: 'login', message: LOGIN_FOR_TEST };
    if (status(e) === 403) return { kind: 'private', message: PRIVATE_COURSE_TEST };
    return { kind: 'error', message: e instanceof Error ? e.message : 'Не удалось собрать тест' };
  };
  try {
    return { kind: 'ok', tests: (await deps.test()).tests };
  } catch (e) {
    if (status(e) !== 403) return fail(e);
  }
  try {
    await deps.enroll();
  } catch (e) {
    return fail(e);
  }
  try {
    return { kind: 'ok', tests: (await deps.test()).tests };
  } catch (e) {
    return fail(e);
  }
}
