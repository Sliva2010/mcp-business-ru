export interface Check {
  valid: boolean;
  reason?: string;
}

const ok: Check = { valid: true };
const fail = (reason: string): Check => ({ valid: false, reason });

const digits = (value: string): number[] => [...value].map(Number);

const weightedSum = (value: string, weights: number[]): number =>
  digits(value).reduce((sum, d, i) => sum + d * (weights[i] ?? 0), 0);

const onlyDigits = (value: string, lengths: number[], name: string): Check | null => {
  if (!/^\d+$/.test(value)) return fail(`${name} должен состоять только из цифр`);
  if (!lengths.includes(value.length)) return fail(`${name} должен содержать ${lengths.join(' или ')} цифр`);
  return null;
};

const INN10 = [2, 4, 10, 3, 5, 9, 4, 6, 8];
const INN11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const INN12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const control = (value: string, weights: number[]): number => (weightedSum(value, weights) % 11) % 10;

export function validateInn(inn: string): Check {
  const format = onlyDigits(inn, [10, 12], 'ИНН');
  if (format) return format;
  const d = digits(inn);
  if (inn.length === 10) {
    return control(inn, INN10) === d[9] ? ok : fail('Неверное контрольное число ИНН');
  }
  return control(inn, INN11) === d[10] && control(inn, INN12) === d[11] ? ok : fail('Неверное контрольное число ИНН');
}

export function validateOgrn(ogrn: string): Check {
  const format = onlyDigits(ogrn, [13, 15], 'ОГРН/ОГРНИП');
  if (format) return format;
  const body = BigInt(ogrn.slice(0, -1));
  const divisor = ogrn.length === 13 ? 11n : 13n;
  const expected = Number((body % divisor) % 10n);
  return expected === Number(ogrn.at(-1)) ? ok : fail('Неверное контрольное число ОГРН/ОГРНИП');
}

export function validateKpp(kpp: string): Check {
  return /^\d{4}[\dA-Z]{2}\d{3}$/.test(kpp)
    ? ok
    : fail('КПП: 9 символов, формат NNNNPPNNN (5–6 символ — цифра или A–Z)');
}

export function validateBic(bic: string): Check {
  const format = onlyDigits(bic, [9], 'БИК');
  if (format) return format;
  return bic.startsWith('04') ? ok : fail('БИК банка РФ начинается с 04');
}

const ACCOUNT_WEIGHTS = Array.from({ length: 23 }, (_, i) => [7, 1, 3][i % 3] as number);

const accountKeyValid = (prefix: string, account: string): boolean =>
  digits(prefix + account).reduce((sum, d, i) => sum + ((d * (ACCOUNT_WEIGHTS[i] ?? 0)) % 10), 0) % 10 === 0;

/** Расчётный счёт проверяется вместе с БИК: последние 3 цифры БИК + 20 цифр счёта. */
export function validateAccount(account: string, bic: string): Check {
  const format = onlyDigits(account, [20], 'Расчётный счёт') ?? validateBicStrict(bic);
  if (format) return format;
  return accountKeyValid(bic.slice(-3), account) ? ok : fail('Счёт не соответствует БИК (неверный контрольный ключ)');
}

/** Корр. счёт: «0» + 5–6 цифры БИК + 20 цифр счёта. */
export function validateCorrAccount(account: string, bic: string): Check {
  const format = onlyDigits(account, [20], 'Корр. счёт') ?? validateBicStrict(bic);
  if (format) return format;
  if (!account.startsWith('301')) return fail('Корр. счёт банка начинается с 301');
  return accountKeyValid(`0${bic.slice(4, 6)}`, account) ? ok : fail('Корр. счёт не соответствует БИК');
}

const validateBicStrict = (bic: string): Check | null => {
  const result = validateBic(bic);
  return result.valid ? null : result;
};

export interface Requisites {
  inn?: string;
  ogrn?: string;
  kpp?: string;
  bic?: string;
  account?: string;
  corr_account?: string;
}

export function validateRequisites(input: Requisites): Record<string, Check> {
  const clean = (v?: string) => v?.replace(/[\s.-]/g, '').toUpperCase();
  const r = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, clean(v)])) as Requisites;
  const result: Record<string, Check> = {};
  if (r.inn) result.inn = validateInn(r.inn);
  if (r.ogrn) result.ogrn = validateOgrn(r.ogrn);
  if (r.kpp) result.kpp = validateKpp(r.kpp);
  if (r.bic) result.bic = validateBic(r.bic);
  if (r.account) result.account = r.bic ? validateAccount(r.account, r.bic) : fail('Для проверки счёта нужен БИК');
  if (r.corr_account) {
    result.corr_account = r.bic
      ? validateCorrAccount(r.corr_account, r.bic)
      : fail('Для проверки корр. счёта нужен БИК');
  }
  if (r.inn && r.kpp && r.inn.length === 12) result.kpp = fail('У ИП (ИНН из 12 цифр) нет КПП');
  if (r.inn && r.ogrn && result.inn?.valid && result.ogrn?.valid) {
    const pair = (r.inn.length === 10 && r.ogrn.length === 13) || (r.inn.length === 12 && r.ogrn.length === 15);
    if (!pair) result.ogrn = fail('ОГРН (13 цифр) соответствует ИНН юрлица (10), ОГРНИП (15) — ИНН ИП (12)');
  }
  return result;
}
