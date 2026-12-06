/**
 * Payment status values shared by both contract versions.
 * The first five are used by V1 and V2. Disputed and Resolved exist only in V2.
 * Kept free of imports so it can be used (and tested) without a browser.
 */
export enum PaymentStatus {
  Created = 0,
  Funded = 1,
  Released = 2,
  Claimed = 3,
  Refunded = 4,
  Disputed = 5,
  Resolved = 6,
}

/** Plain names for exports and logs, in the same order as the enum. */
export const STATUS_NAMES: readonly string[] = ['Created', 'Funded', 'Released', 'Claimed', 'Refunded', 'Disputed', 'Resolved']
