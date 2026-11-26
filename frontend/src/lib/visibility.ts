// Видимость курса: в Сообществе (is_public) или только по ссылке

export const visibilityHint = (isPublic: boolean) =>
  isPublic ? 'Курс виден всем в Сообществе' : 'Курс видят только те, у кого есть ссылка';

// Подсказка у «Поделиться»: ссылка открывает курс и вне Сообщества
export const SHARE_NOTE = 'Ссылка работает, даже если курса нет в Сообществе';

// Переключать видимость может только автор курса
export const canToggleVisibility = (createdBy: string, userId: string | undefined) => !!userId && createdBy === userId;
