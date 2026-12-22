import type { PiiToggles } from './types';

export const DEFAULT_ALLOWLISTED_DOMAINS = [
  'localhost',
  '127.0.0.1',
  'mail.google.com',
  'app.intercom.com',
  'zendesk.com',
  'gorgias.com',
  'freshdesk.com',
  'app.frontapp.com',
  'chatgpt.com',
  'claude.ai',
];

export const DEFAULT_PII_TOGGLES: PiiToggles = {
  email: true,
  phone: true,
  ssn: true,
  creditCard: true,
  orderId: true,
  customTerm: true,
};

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
