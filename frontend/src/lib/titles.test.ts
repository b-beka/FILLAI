import { describe, expect, it } from 'vitest';
import { cleanTitle } from './titles';

describe('cleanTitle', () => {
  it('убирает «Модуль N:» и эмодзи', () => {
    expect(cleanTitle('Модуль 1: Взгляд дизайнера — учимся видеть невидимое 👁️')).toBe('Взгляд дизайнера — учимся видеть невидимое');
  });
  it('убирает ведущее «N.» и «Модуль N:»', () => {
    expect(cleanTitle('2. Модуль 2: Руки дизайнера — от теории к микро-проекту 🛠️')).toBe('Руки дизайнера — от теории к микро-проекту');
  });
  it('убирает «Урок N.»', () => {
    expect(cleanTitle('Урок 3. Цвет')).toBe('Цвет');
  });
  it('не трогает обычные названия', () => {
    expect(cleanTitle('C++ для начинающих')).toBe('C++ для начинающих');
    expect(cleanTitle('3D-печать')).toBe('3D-печать');
    expect(cleanTitle('3.14 и окружности')).toBe('3.14 и окружности');
  });
  it('эмодзи посреди текста без двойного пробела', () => {
    expect(cleanTitle('Цвет 🎨 и свет')).toBe('Цвет и свет');
  });
  it('символы и ключевые слова с цифрами не трогает', () => {
    for (const t of ['A → B', '⌀10', 'Adobe® Photoshop®', 'Windows™', 'Урок 3D-моделирования', 'Module 3D printing', 'Урок 1С', 'می‌خواهم']) expect(cleanTitle(t)).toBe(t);
  });
  it('эмодзи между словами и у скобок', () => {
    expect(cleanTitle('Дизайн🎨Курс')).toBe('Дизайн Курс');
    expect(cleanTitle('Текст (👋 пример)')).toBe('Текст (пример)');
    expect(cleanTitle('Текст (пример 👋)')).toBe('Текст (пример)');
  });
  it('«▶ Старт» и «Привет 👋!»', () => {
    expect(cleanTitle('▶ Старт')).toBe('Старт');
    expect(cleanTitle('Привет 👋!')).toBe('Привет!');
    expect(cleanTitle('👨‍🎨 Дизайнер')).toBe('Дизайнер');
  });
  it('пустой результат даёт исходник без эмодзи', () => {
    expect(cleanTitle('Модуль 1 🎨')).toBe('Модуль 1');
  });
});
