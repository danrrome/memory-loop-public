// Public error values and class identity without HTTP or Node imports.
const errors = {
  WRONG_ANSWER: [422, "Неправильно. Попробуйте ещё раз."],
  AI_CONSENT_REQUIRED: [
    403,
    "Разрешите передачу материалов ИИ в настройках конфиденциальности.",
  ],
  PRIVACY_NOT_CONFIGURED: [503, "Управление аккаунтом временно недоступно."],
  REAUTHENTICATION_REQUIRED: [403, "Подтвердите личность ещё раз."],
  FORBIDDEN: [403, "Доступ к этому действию не разрешён."],
  RATE_LIMITED: [429, "Лимит запросов временно исчерпан."],
  INVALID_REQUEST: [400, "Проверьте поля запроса."],
  NOT_FOUND: [404, "Ресурс не найден."],
  STALE_VERSION: [409, "Данные изменились. Обновите экран."],
  CONFLICT: [409, "Действие конфликтует с текущим состоянием."],
  INVALID_AUTH_TOKEN: [401, "Войдите заново."],
  INVALID_AUTH_IDENTITY: [401, "Войдите заново."],
  SESSION_UNAVAILABLE: [401, "Войдите заново."],
  ACCOUNT_UNAVAILABLE: [403, "Аккаунт недоступен."],
  AUTH_NOT_CONFIGURED: [503, "Вход пока не настроен."],
  AUTH_PROVIDER_UNAVAILABLE: [503, "Сервис входа временно недоступен."],
  UNSAFE_RUNTIME_ROLE: [503, "Сервер временно недоступен."],
  PAYLOAD_TOO_LARGE: [413, "Запрос слишком большой."],
};
export class ProductApiError extends Error {
  constructor(code) {
    super(errors[code]?.[1] || "Не удалось выполнить запрос.");
    this.code = code;
  }
}
errors.MEDIA_NOT_CONFIGURED = [503, "Хранилище файлов пока не настроено."];
errors.EMAIL_NOT_CONFIRMED = [403, "Подтвердите адрес почты."];
errors.IDEMPOTENCY_CONFLICT = [
  409,
  "Этот идентификатор запроса уже использован с другими данными.",
];

export { errors as productErrors };
