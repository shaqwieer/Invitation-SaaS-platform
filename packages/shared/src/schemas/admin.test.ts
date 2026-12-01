import { describe, expect, it } from 'vitest';
import { contactWhatsAppLink, toInstagramHandle, updateSettingsSchema } from './admin.js';

const BRAND = {
  brandNameAr: 'يا هلا',
  brandNameEn: 'Yahla',
  taglineAr: '',
  taglineEn: '',
  logoMark: 'ي',
};

describe('toInstagramHandle', () => {
  it.each([
    ['https://www.instagram.com/yahlainvite?avpt=aWN0aG41b2hueDQ4', 'yahlainvite'],
    ['instagram.com/yahlainvite/', 'yahlainvite'],
    ['@yahlainvite', 'yahlainvite'],
    ['  yahla.invite_1  ', 'yahla.invite_1'],
  ])('reduces %s to the bare handle', (raw, handle) => {
    expect(toInstagramHandle(raw)).toBe(handle);
  });
});

describe('contactWhatsAppLink', () => {
  it('links the digits of a spaced international number', () => {
    expect(contactWhatsAppLink('+966 55 800 4781')).toBe('https://wa.me/966558004781');
  });

  it('accepts the local form a Saudi operator types', () => {
    expect(contactWhatsAppLink('0558004781')).toBe('https://wa.me/966558004781');
  });

  it('gives no link for something that is not a mobile number', () => {
    expect(contactWhatsAppLink('12')).toBeNull();
  });
});

describe('updateSettingsSchema contacts', () => {
  it('stores the handle, not the tracking link, and lower-cases the email', () => {
    const parsed = updateSettingsSchema.parse({
      ...BRAND,
      contactWhatsapp: ' +966 55 800 4781 ',
      contactInstagram: 'https://www.instagram.com/yahlainvite?avpt=aWN0aG41b2hueDQ4',
      contactEmail: 'MyAhlaInvite@gmail.com',
    });

    expect(parsed.contactWhatsapp).toBe('+966 55 800 4781');
    expect(parsed.contactInstagram).toBe('yahlainvite');
    expect(parsed.contactEmail).toBe('myahlainvite@gmail.com');
  });

  it('turns an emptied field into null so the footer line disappears', () => {
    const parsed = updateSettingsSchema.parse({
      ...BRAND,
      contactWhatsapp: '',
      contactInstagram: ' ',
      contactEmail: '',
    });

    expect(parsed.contactWhatsapp).toBeNull();
    expect(parsed.contactInstagram).toBeNull();
    expect(parsed.contactEmail).toBeNull();
  });

  it('leaves contacts untouched when a client does not send them', () => {
    const parsed = updateSettingsSchema.parse(BRAND);
    expect(parsed).not.toHaveProperty('contactWhatsapp');
    expect(parsed).not.toHaveProperty('contactEmail');
  });

  it.each([
    ['contactWhatsapp', '12345'],
    ['contactInstagram', 'not a handle!'],
    ['contactEmail', 'myahlainvite'],
  ])('refuses a malformed %s', (field, value) => {
    expect(updateSettingsSchema.safeParse({ ...BRAND, [field]: value }).success).toBe(false);
  });
});
