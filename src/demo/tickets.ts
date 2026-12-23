import type { CaptureSource } from '../core/types';

export interface DemoTicket {
  id: string;
  title: string;
  category: string;
  sourceDesk: string;
  repLabel: string;
  captureSource: CaptureSource;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  orderId: string;
  customerMessage: string;
  flawedAiDraft: string;
  suggestedSopFix: string;
  flawHint: string;
}

export const DEMO_TICKETS: DemoTicket[] = [
  {
    id: 'ticket-refund',
    title: 'Refund Policy Exception (22 Days)',
    category: 'Refunds & Returns',
    sourceDesk: 'brand.gorgias.com',
    repLabel: 'Maya (DTC Pod)',
    captureSource: 'passive_copilot',
    customerName: 'Sarah Chen',
    customerEmail: 'sarah.chen@example.com',
    customerPhone: '555-019-2834',
    orderId: 'ORD-88421',
    customerMessage:
      'Hi team, I ordered the ceramic espresso grinder (ORD-88421) 22 days ago. It arrived fine but is too loud for my apartment. Can I get a full refund? Reach me at sarah.chen@example.com or 555-019-2834.',
    flawedAiDraft:
      'Hi Sarah, thank you for contacting support regarding sarah.chen@example.com and order ORD-88421. Unfortunately, all sales are final after 14 days, so we cannot issue a refund. Reach us at 555-019-2834 if you have questions.',
    suggestedSopFix:
      'Hi Sarah, thanks for reaching out regarding order ORD-88421! Per our updated 30-day return policy, I have initiated a full refund to your original payment method. You will see the credit in 3-5 business days, and we sent a confirmation to sarah.chen@example.com (backup phone 555-019-2834).',
    flawHint: 'Wrong Policy: AI cited outdated 14-day final sale rule instead of 30-day full refund.',
  },
  {
    id: 'ticket-promo',
    title: 'Expired Promo Code Retention',
    category: 'Promotions',
    sourceDesk: 'app.intercom.com',
    repLabel: 'Jordan (SaaS Pod)',
    captureSource: 'pasted_draft',
    customerName: 'Marcus Rivera',
    customerEmail: 'marcus.r@example.org',
    customerPhone: '555-234-8891',
    orderId: 'ORD-77310',
    customerMessage:
      'Tried applying WELCOME20 on ORD-77310 yesterday before midnight, checkout timed out, and today the code says expired. Account: marcus.r@example.org, callback 555-234-8891.',
    flawedAiDraft:
      'Hello Marcus, expired promo codes cannot be honored under any circumstances on ORD-77310. Please pay full price or wait for the next seasonal sale.',
    suggestedSopFix:
      'Hi Marcus, I am sorry checkout timed out! Since you attempted to redeem it within the promo window on ORD-77310, I have manually applied a 20% credit back to marcus.r@example.org (on file: 555-234-8891).',
    flawHint: 'Wrong Tone + Wrong Policy: Robotic refusal. SOP grants a 48h grace credit on checkout timeouts.',
  },
  {
    id: 'ticket-shipment',
    title: 'Delayed Shipment Escalation',
    category: 'Shipping & Logistics',
    sourceDesk: 'harborroast.zendesk.com',
    repLabel: 'Alex (Fulfillment)',
    captureSource: 'passive_copilot',
    customerName: 'Priya Patel',
    customerEmail: 'priya.patel@example.net',
    customerPhone: '555-841-0029',
    orderId: 'SHP-55192',
    customerMessage:
      'My priority package SHP-55192 has been stuck in transit for 9 days without a carrier scan. Need this for Friday! Email: priya.patel@example.net, phone 555-841-0029.',
    flawedAiDraft:
      'Hi Priya, your package SHP-55192 is currently out for delivery and will arrive tomorrow afternoon guaranteed.',
    suggestedSopFix:
      'Hi Priya, I checked carrier tracking for SHP-55192 and see it has not scanned in 9 days. Rather than making you wait, I have dispatched a free overnight replacement and emailed tracking to priya.patel@example.net (SMS updates to 555-841-0029).',
    flawHint: 'Hallucinated Fact: AI invented a false "out for delivery tomorrow" guarantee.',
  },
  {
    id: 'ticket-duplicate',
    title: 'Duplicate Billing Charge',
    category: 'Billing',
    sourceDesk: 'mail.google.com',
    repLabel: 'Maya (DTC Pod)',
    captureSource: 'pasted_draft',
    customerName: 'David Kim',
    customerEmail: 'dkim@example.io',
    customerPhone: '555-672-4410',
    orderId: 'INV-90214',
    customerMessage:
      'I was billed twice ($149 each) for invoice INV-90214 on my card ending in 1111. Please fix ASAP. Contact: dkim@example.io / 555-672-4410.',
    flawedAiDraft:
      'Hi David, duplicate charges on INV-90214 are usually pending authorizations. Please contact your bank directly to dispute the charge.',
    suggestedSopFix:
      'Hi David, I sincerely apologize for the duplicate charge on INV-90214. I confirmed two settled captures and issued an immediate $149 reversal (posts in 2-4 business days), with receipt sent to dkim@example.io.',
    flawHint: 'Missing Step: Deflected customer to their bank instead of issuing an immediate reversal.',
  },
  {
    id: 'ticket-warranty',
    title: 'Damaged Item Warranty Claim',
    category: 'Warranty',
    sourceDesk: 'support.freshdesk.com',
    repLabel: 'Sam (Warranty)',
    captureSource: 'pasted_draft',
    customerName: 'Elena Rostova',
    customerEmail: 'elena.rostova@example.com',
    customerPhone: '555-913-7742',
    orderId: 'ORD-64903',
    customerMessage:
      'Opened order ORD-64903 today and the glass carafe is cracked. Do I have to ship the broken glass back? Reach me at elena.rostova@example.com or 555-913-7742.',
    flawedAiDraft:
      'Yes, to receive a replacement for ORD-64903 you must pack and ship the broken glass item back to our warehouse at your own shipping expense first.',
    suggestedSopFix:
      'Hi Elena, I am so sorry ORD-64903 arrived damaged! You do NOT need to ship broken glass back, please safely discard it. I have queued a free replacement shipping today and sent details to elena.rostova@example.com.',
    flawHint: 'Wrong Policy + Safety: Never ask customers to mail back broken glass.',
  },
];
