// Помилка API з машинним кодом і людським текстом. Формат відповіді — схема Error в api/openapi.yaml.
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what = 'Запис') => new ApiError(404, 'not_found', `${what} не знайдено`);
export const badState = (message: string) => new ApiError(409, 'invalid_state', message);
