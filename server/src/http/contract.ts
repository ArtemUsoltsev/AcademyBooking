// Контракт як джерело правди: маршрути реєструються з api/openapi.yaml за operationId,
// параметри й тіла запитів перевіряються тими самими схемами, що й у документі для ІТ.
import { readFileSync } from 'node:fs';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { parse as parseYaml } from 'yaml';
import { ApiError } from '../domain/errors.ts';

const addFormats = (addFormatsModule as any).default ?? addFormatsModule;

export const CONTRACT_PATH = new URL('../../../api/openapi.yaml', import.meta.url);
export const contractText = readFileSync(CONTRACT_PATH, 'utf8');
export const contract = parseYaml(contractText) as any;

const METHODS = ['get', 'post', 'patch', 'put', 'delete'] as const;
export type Method = (typeof METHODS)[number];

export interface Operation {
  id: string;
  method: Method;
  path: string; // /bookings/{id}
  honoPath: string; // /bookings/:id
  public: boolean;
  successStatus: number;
  validateParams: ValidateFunction | null;
  validateQuery: ValidateFunction | null;
  validateBody: ValidateFunction | null;
  bodyRequired: boolean;
  arrayQuery: Set<string>;
  responseSchemaPointer: string | null;
}

const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

function makeAjv(coerce: boolean) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, coerceTypes: coerce ? 'array' : false, useDefaults: true });
  addFormats(ajv);
  ajv.addSchema(contract, 'openapi');
  return ajv;
}
export const ajvBody = makeAjv(false);
const ajvParams = makeAjv(true);

const deref = (o: any): any => {
  if (o?.$ref) {
    const parts = o.$ref.replace(/^#\//, '').split('/');
    return deref(parts.reduce((x: any, k: string) => x[k.replace(/~1/g, '/').replace(/~0/g, '~')], contract));
  }
  return o;
};

/** Посилання '#/components/…' у винесених схемах параметрів — на документ контракту. */
const rebase = (o: any): any =>
  Array.isArray(o) ? o.map(rebase)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === '$ref' && typeof v === 'string' && v.startsWith('#/') ? `openapi${v}` : rebase(v)]))
  : o;

function paramsValidator(params: any[], where: 'path' | 'query') {
  const list = params.map(deref).filter((p) => p.in === where);
  if (!list.length) return { fn: null, arrays: new Set<string>() };
  const schema = {
    type: 'object',
    properties: Object.fromEntries(list.map((p) => [p.name, rebase(p.schema ?? {})])),
    required: list.filter((p) => p.required).map((p) => p.name),
  };
  const arrays = new Set(list.filter((p) => deref(p.schema)?.type === 'array').map((p) => p.name));
  return { fn: ajvParams.compile(schema), arrays };
}

export function operations(): Operation[] {
  const out: Operation[] = [];
  const globalSecure = (contract.security ?? []).length > 0;
  for (const [path, item] of Object.entries<any>(contract.paths)) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])];
      const pathV = paramsValidator(params, 'path');
      const queryV = paramsValidator(params, 'query');
      const content = op.requestBody ? deref(op.requestBody).content?.['application/json'] : null;
      const bodyPointer = content ? `openapi#/paths/${esc(path)}/${method}/requestBody/content/application~1json/schema` : null;
      const okCode = Object.keys(op.responses ?? {}).find((c) => c.startsWith('2')) ?? '200';
      const okResp = deref(op.responses?.[okCode]);
      const respJson = okResp?.content?.['application/json'];
      out.push({
        id: op.operationId,
        method,
        path,
        honoPath: path.replace(/\{(\w+)\}/g, ':$1'),
        public: op.security ? op.security.length === 0 : !globalSecure,
        successStatus: Number(okCode),
        validateParams: pathV.fn,
        validateQuery: queryV.fn,
        validateBody: bodyPointer ? ajvBody.compile({ $ref: bodyPointer }) : null,
        bodyRequired: !!deref(op.requestBody)?.required,
        arrayQuery: queryV.arrays,
        responseSchemaPointer: respJson ? (op.responses[okCode].$ref
          ? `openapi#/components/responses/${op.responses[okCode].$ref.split('/').pop()}/content/application~1json/schema`
          : `openapi#/paths/${esc(path)}/${method}/responses/${okCode}/content/application~1json/schema`) : null,
      });
    }
  }
  return out;
}

const TYPES: Record<string, string> = { string: 'текст', integer: 'ціле число', number: 'число', boolean: 'так чи ні', array: 'перелік', object: 'об\'єкт', null: 'порожнє значення' };
const FORMATS: Record<string, string> = { 'date-time': 'дата з часом', date: 'дата', email: 'адреса пошти' };
/** Пояснення порушення схеми людською мовою: бібліотека дає лише англійські. */
export function explain(e: { keyword: string; params: Record<string, any> }): string {
  const p = e.params;
  switch (e.keyword) {
    case 'required': return `немає обов'язкового поля ${p.missingProperty}`;
    case 'type': return `очікується ${[p.type].flat().map((t: string) => TYPES[t] ?? t).join(' або ')}`;
    case 'enum': return `дозволені значення: ${(p.allowedValues ?? []).filter((v: unknown) => v !== null).join(', ')}`;
    case 'const': return `має бути «${p.allowedValue}»`;
    case 'format': return `має бути ${FORMATS[p.format] ?? p.format}`;
    case 'maxLength': return `задовгий текст: не більше ${p.limit} символів`;
    case 'minLength': return p.limit === 1 ? 'не може бути порожнім' : `закороткий текст: від ${p.limit} символів`;
    case 'maximum': return `не більше ${p.limit}`;
    case 'minimum': return `не менше ${p.limit}`;
    case 'maxItems': return `забагато позицій: не більше ${p.limit}`;
    case 'minItems': return `замало позицій: не менше ${p.limit}`;
    case 'pattern': return 'значення записано не так';
    case 'additionalProperties': return `зайве поле ${p.additionalProperty}`;
    default: return 'значення не підходить';
  }
}

export function check(fn: ValidateFunction | null, data: unknown, where: string) {
  if (!fn) return;
  if (!fn(data)) {
    throw new ApiError(400, 'validation_error', `Некоректні дані запиту (${where})`, {
      errors: (fn.errors ?? []).map((e) => ({ path: e.instancePath || '/', message: explain(e), params: e.params })),
    });
  }
}

/** Для тестів: перевірити відповідь схемою з контракту. */
const responseValidators = new Map<string, ValidateFunction>();
export function validateResponse(op: Operation, data: unknown) {
  if (!op.responseSchemaPointer) return [];
  let fn = responseValidators.get(op.id);
  if (!fn) {
    fn = ajvBody.compile({ $ref: op.responseSchemaPointer });
    responseValidators.set(op.id, fn);
  }
  return fn(data) ? [] : (fn.errors ?? []);
}
