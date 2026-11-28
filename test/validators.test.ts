import { describe, expect, it } from 'vitest';
import {
  validateAccount,
  validateBic,
  validateCorrAccount,
  validateInn,
  validateKpp,
  validateOgrn,
  validateRequisites,
} from '../src/validators.js';

// Публичные реквизиты ПАО Сбербанк
const SBER = {
  inn: '7707083893',
  ogrn: '1027700132195',
  kpp: '773601001',
  bic: '044525225',
  corr: '30101810400000000225',
};

describe('ИНН', () => {
  it('принимает корректный ИНН юрлица', () => expect(validateInn(SBER.inn).valid).toBe(true));
  it('принимает корректный ИНН физлица (12 цифр)', () => expect(validateInn('500100732259').valid).toBe(true));
  it('ловит опечатку в одной цифре', () => expect(validateInn('7707083894').valid).toBe(false));
  it('ловит перестановку соседних цифр', () => expect(validateInn('7707038893').valid).toBe(false));
  it('отклоняет неверную длину и буквы', () => {
    expect(validateInn('12345').reason).toMatch(/10 или 12/);
    expect(validateInn('77070838A3').reason).toMatch(/только из цифр/);
  });
});

describe('ОГРН / ОГРНИП', () => {
  it('принимает ОГРН', () => expect(validateOgrn(SBER.ogrn).valid).toBe(true));
  it('принимает ОГРНИП', () => expect(validateOgrn('304500116000157').valid).toBe(true));
  it('ловит ошибку', () => expect(validateOgrn('1027700132196').valid).toBe(false));
});

describe('КПП и БИК', () => {
  it('КПП: цифры и буквы в 5–6 позиции', () => {
    expect(validateKpp(SBER.kpp).valid).toBe(true);
    expect(validateKpp('7736AB001').valid).toBe(true);
    expect(validateKpp('77360100').valid).toBe(false);
  });
  it('БИК банка РФ', () => {
    expect(validateBic(SBER.bic).valid).toBe(true);
    expect(validateBic('144525225').valid).toBe(false);
  });
});

describe('Счета', () => {
  it('корр. счёт соответствует БИК', () => expect(validateCorrAccount(SBER.corr, SBER.bic).valid).toBe(true));
  it('корр. счёт чужого банка не проходит', () =>
    expect(validateCorrAccount(SBER.corr, '040349602').valid).toBe(false));
  it('расчётный счёт: ключ по 3 последним цифрам БИК', () => {
    // Ключ (9-я цифра) вычислен для БИК 044525225; соседний номер с тем же ключом должен не пройти
    expect(validateAccount('40702810638000000000', SBER.bic).valid).toBe(true);
    expect(validateAccount('40702810638000000001', SBER.bic).valid).toBe(false);
  });
});

describe('validateRequisites', () => {
  it('чистит пробелы, точки и дефисы', () => {
    const r = validateRequisites({ inn: '7707 083 893', corr_account: '301.01.810.4.0000.0000225', bic: SBER.bic });
    expect(r.inn?.valid).toBe(true);
    expect(r.corr_account?.valid).toBe(true);
  });
  it('требует БИК для счёта', () => {
    expect(validateRequisites({ account: '40702810638000000000' }).account?.reason).toMatch(/нужен БИК/);
  });
  it('у ИП нет КПП', () => {
    expect(validateRequisites({ inn: '500100732259', kpp: SBER.kpp }).kpp?.valid).toBe(false);
  });
  it('ОГРН юрлица не подходит к ИНН ИП', () => {
    expect(validateRequisites({ inn: '500100732259', ogrn: SBER.ogrn }).ogrn?.valid).toBe(false);
  });
});
