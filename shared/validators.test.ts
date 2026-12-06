import { describe, expect, test } from 'bun:test'
import { isValidCnpj, isValidCpf, isValidCuit, normalizeBrTaxId, normalizeCoPhone } from './validators.js'

describe('validators', () => {
  test('CPF check digits', () => {
    expect(isValidCpf('123.456.789-09')).toBe(true)
    expect(isValidCpf('123.456.789-10')).toBe(false)
    expect(isValidCpf('111.111.111-11')).toBe(false)
  })

  test('CNPJ check digits', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true)
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false)
  })

  test('normalizes Brazilian tax ids to the formatted form BlindPay expects', () => {
    expect(normalizeBrTaxId('12345678909')).toBe('123.456.789-09')
    expect(normalizeBrTaxId('11222333000181')).toBe('11.222.333/0001-81')
    expect(normalizeBrTaxId('123')).toBeNull()
  })

  test('CUIT check digit', () => {
    expect(isValidCuit('20-12345678-6')).toBe(true)
    expect(isValidCuit('20-12345678-5')).toBe(false)
  })

  test('Colombian mobile', () => {
    expect(normalizeCoPhone('3001234567')).toBe('+573001234567')
    expect(normalizeCoPhone('+57 300 123 4567')).toBe('+573001234567')
    expect(normalizeCoPhone('2001234567')).toBeNull()
  })
})
